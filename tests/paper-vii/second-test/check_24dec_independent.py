"""24 December 2026: an independent check of the settled-succession test before it is written into paper VII.
It changes nothing in the plan, the program or the stored results.

What is independent of analysis.py here:
- the coup list, Polity5 and Archigos are read again with pandas, and the incumbent on 31 December of the year before is
  found by a merge on dates, not by the program's loop;
- the office category and the leader's entry are coded again from the plan's words;
- the model is fitted by scipy's optimiser on the log-likelihood, not by the program's Newton steps, and the
  country-clustered errors are computed from grouped score sums.
What is reused: the program's table matching Polity's country names to Maddison's codes, and its Maddison loader
(a lookup table, taken from the program's namespace), since GDP only decides which rows have a wealth figure.

Usage: python3 -I check_24dec_independent.py POLITY_CSV POWELL_THYNE ARCHIGOS_DTA MADDISON_CSV STORED_RESULTS_JSON"""
import json, math, sys, os, runpy, tempfile
import numpy as np
import pandas as pd
from scipy.optimize import minimize

POL, PT, ARC, MAD, STORED = sys.argv[1:6]
HERE = os.path.dirname(os.path.abspath(__file__))

# ---- the program's namespace, only for the country-name table and the Maddison figures
tmp = tempfile.mkdtemp()
old_argv = sys.argv
sys.argv = ["analysis.py", POL, PT, ARC, MAD, os.path.join(tmp, "unused.json")]
import io, contextlib
with contextlib.redirect_stdout(io.StringIO()):
    ns = runpy.run_path(os.path.join(HERE, "analysis.py"))
sys.argv = old_argv
cross, mad = ns["cross"], ns["mad"]

# ---- Polity5, read again
P = pd.read_csv(POL, encoding="utf-8-sig", usecols=["ccode", "year", "exrec", "durable"])
P["ccode"] = P["ccode"].astype(float).astype(int); P["year"] = P["year"].astype(float).astype(int)
P = P.drop_duplicates(["ccode", "year"], keep="last")
prev = P.rename(columns={"exrec": "exrec_prev", "durable": "durable_prev"}).assign(year=lambda d: d["year"] + 1)
D = P[["ccode", "year"]].merge(prev, on=["ccode", "year"], how="inner")
D = D[(D["year"] >= 1951) & (D["year"] <= 2015)]
D = D[D["exrec_prev"].notna() & (D["exrec_prev"] >= 0) & D["durable_prev"].notna()].copy()
D["office"] = D["exrec_prev"].astype(int).map({8: "removable", 1: "hereditary", 2: "hereditary", 4: "seized"}).fillna("other")

# ---- the coup list, read again
with open(PT, encoding="utf-8") as f:
    sep = "\t" if "\t" in f.readline() else ","
C = pd.read_csv(PT, sep=sep)
C["cc"] = pd.to_numeric(C["ccode_polity"], errors="coerce").fillna(pd.to_numeric(C["ccode"], errors="coerce")) if "ccode_polity" in C.columns else pd.to_numeric(C["ccode"], errors="coerce")
C["cc"] = C["cc"].astype(int); C["year"] = pd.to_numeric(C["year"]).astype(int)
anyc = C.groupby(["cc", "year"]).size().rename("n_att").reset_index()
succ = C[pd.to_numeric(C["coup"]) == 2].groupby(["cc", "year"]).size().rename("n_succ").reset_index()
D = D.merge(anyc, left_on=["ccode", "year"], right_on=["cc", "year"], how="left").drop(columns="cc")
D = D.merge(succ, left_on=["ccode", "year"], right_on=["cc", "year"], how="left").drop(columns="cc")
D["any"] = (D["n_att"].fillna(0) > 0).astype(int); D["succ"] = (D["n_succ"].fillna(0) > 0).astype(int)

# ---- Archigos 4.1: who held office on 31 December of the year before, by a merge on dates
A = pd.read_stata(ARC, convert_categoricals=True)
A["s"] = pd.to_datetime(A["startdate"], errors="coerce"); A["e"] = pd.to_datetime(A["enddate"], errors="coerce")
A = A[A["s"].notna()][["ccode", "s", "e", "entry"]].copy(); A["ccode"] = A["ccode"].astype(int); A["entry"] = A["entry"].astype(str).str.strip()
TO_COW = {364: 365, 769: 770, 818: 816, 626: 625, 529: 530, 342: 345, 347: 345, 525: 626, 679: 678}   # the plan's list
D["cow"] = D["ccode"].map(lambda c: TO_COW.get(c, c))
D["d"] = pd.to_datetime(dict(year=D["year"] - 1, month=12, day=31))
M = D[["ccode", "year", "cow", "d"]].merge(A, left_on="cow", right_on="ccode", how="left", suffixes=("", "_a"))
M = M[(M["s"] <= M["d"]) & (M["e"].isna() | (M["e"] >= M["d"]))]
M = M.sort_values("s").groupby(["ccode", "year"]).tail(1)[["ccode", "year", "entry", "s"]]
D = D.merge(M, on=["ccode", "year"], how="left")
D["irr"] = D["entry"].map({"Regular": 0.0, "Irregular": 1.0})
D["tenure"] = (D["d"] - D["s"]).dt.days / 365.25

# ---- wealth, from the program's table
D["gdp"] = [mad.get((cross.get(c), y - 1)) if cross.get(c) else None for c, y in zip(D["ccode"], D["year"])]
R = D[D["gdp"].notna() & (D["gdp"] > 0) & D["irr"].notna()].copy()


def fit(df, ycol, with_entry=True, extra=()):
    cols = [np.ones(len(df))] + [(df["office"] == k).astype(float).values for k in ("hereditary", "seized", "other")]
    names = ["const", "hereditary", "seized", "other"]
    if with_entry:
        cols.append(df["irr"].values); names.append("irregular")
    cols += [np.log(df["gdp"].values.astype(float)), np.log1p(df["durable_prev"].values.astype(float))]; names += ["log_gdp", "log1p_durable"]
    for nm, v in extra:
        cols.append(v); names.append(nm)
    X = np.column_stack(cols); y = df[ycol].values.astype(float)
    nll = lambda b: np.sum(np.logaddexp(0, X @ b)) - y @ (X @ b)
    grad = lambda b: X.T @ (1 / (1 + np.exp(-(X @ b))) - y)
    b = minimize(nll, np.zeros(X.shape[1]), jac=grad, method="BFGS", options={"gtol": 1e-9, "maxiter": 5000}).x
    p = 1 / (1 + np.exp(-(X @ b)))
    bread = np.linalg.inv((X * (p * (1 - p))[:, None]).T @ X)
    S = pd.DataFrame(X * (y - p)[:, None]).groupby(df["ccode"].values).sum().values     # score sums by country
    G, (n, k) = S.shape[0], X.shape
    V = bread @ (S.T @ S) @ bread * (G / (G - 1)) * ((n - 1) / (n - k))
    se = np.sqrt(np.diag(V))
    return {nm: (math.exp(b[i]), math.exp(b[i] - 1.96 * se[i]), math.exp(b[i] + 1.96 * se[i])) for i, nm in enumerate(names)}, n, G, int(y.sum())


stored = json.load(open(STORED))
bad = []
# 1. the counts table
for k in ("removable", "hereditary", "seized", "other"):
    for e, lab in ((0.0, "regular"), (1.0, "irregular")):
        sub = R[(R["office"] == k) & (R["irr"] == e)]
        mine = {"years": len(sub), "attempts": int(sub["any"].sum()), "successes": int(sub["succ"].sum())}
        if mine != stored["counts"][f"{k}_{lab}"]:
            bad.append((k, lab, mine, stored["counts"][f"{k}_{lab}"]))
print("rows", len(R), "| countries", R["ccode"].nunique(), "| years with an attempt", int(R["any"].sum()), "| counts table differs in:", bad)


def compare(label, mine, st):
    worst = 0.0
    for nm, (o, lo, hi) in mine.items():
        for a, b in ((o, st[nm]["or"]), (lo, st[nm]["lo"]), (hi, st[nm]["hi"])):
            worst = max(worst, abs(a - b) / b)
    print(f"{label}: largest relative difference from the stored values {worst:.2e}")
    return worst


w = []
mB, n, G, ev = fit(R, "any"); assert (n, G, ev) == (stored["model_B_primary"]["n"], stored["model_B_primary"]["countries"], stored["model_B_primary"]["events"]), (n, G, ev)
w.append(compare("model B (primary)", mB, stored["model_B_primary"]))
mA, *_ = fit(R, "any", with_entry=False); w.append(compare("model A (without the entry)", mA, stored["model_A_without_entry"]))
m3, *_ = fit(R, "succ"); w.append(compare("check 3 (successful coups only)", m3, stored["check3_successful_only"]))
R5 = R[R["tenure"].notna()]
m5, *_ = fit(R5, "any", extra=(("log1p_tenure", np.log1p(np.maximum(R5["tenure"].values, 0.0))),)); w.append(compare("check 5 (years in office)", m5, stored["check5_tenure"]))
print("primary, independent fit: leader came in against the rules %.2f (%.2f to %.2f); seized %.2f (%.2f to %.2f); hereditary %.2f (%.2f to %.2f)"
      % (*mB["irregular"], *mB["seized"], *mB["hereditary"]))
print("RESULT:", "the independent check agrees with the stored result" if not bad and max(w) < 1e-4 else "DIFFERENCES FOUND")
