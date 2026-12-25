"""Paper VII, the next test: a settled rule of succession against removability. Runs the plan fixed at 18:51 on 13 December 2026
(plan.md, sha256 33e74b27...). Loaders, coding of the office, controls and model as in tests/VII_H1/analysis.py.
Usage: python3 -I analysis.py POLITY_CSV POWELL_THYNE ARCHIGOS_DTA MADDISON_CSV OUT_JSON"""
import csv, json, math, sys, re, unicodedata, warnings
import numpy as np
import pandas as pd

warnings.simplefilter("ignore")
POL, PT, ARC, MAD, OUT = sys.argv[1:6]


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


# ---- Polity5 (as H1)
pol, names = {}, {}
with open(POL, encoding="utf-8-sig") as f:
    for r in csv.DictReader(f):
        c, y = int(float(r["ccode"])), int(float(r["year"]))
        pol[(c, y)] = {"exrec": num(r["exrec"]), "durable": num(r["durable"])}
        names[c] = r["country"].strip()

# ---- Powell and Thyne (as H1)
pt_any, pt_succ = {}, {}
with open(PT, encoding="utf-8") as f:
    delim = "\t" if "\t" in f.readline() else ","
    f.seek(0)
    for r in csv.DictReader(f, delimiter=delim):
        c = int(num(r.get("ccode_polity")) or num(r.get("ccode"))); y = int(num(r["year"]))
        pt_any[(c, y)] = 1
        if num(r["coup"]) == 2:
            pt_succ[(c, y)] = 1

# ---- Maddison 2023 (as H1, with Polity5's "South Vietnam")
def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z ]", " ", s); s = re.sub(r"\b(the|of|republic|rep|democratic|dem|people s|peoples|federal|fed|islamic|kingdom|state|states)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


mad, mad_names = {}, {}
with open(MAD, encoding="utf-8") as f:
    for r in csv.DictReader(f):
        g = num(r["gdp_per_capita"]); mad_names[r["country_code"]] = r["country"]
        if g:
            mad[(r["country_code"], int(r["year"]))] = g
MANUAL = {
    "United States": "USA", "Korea South": "KOR", "Korea North": "PRK", "UK": "GBR", "United Kingdom": "GBR", "USSR": "SUN",
    "Russia": "RUS", "Congo Kinshasa": "COD", "Congo-Kinshasa": "COD", "Congo Brazzaville": "COG", "Congo-Brazzaville": "COG",
    "Ivory Coast": "CIV", "Cote D'Ivoire": "CIV", "Germany West": "DEU", "Germany East": "DEU", "Germany": "DEU",
    "Vietnam North": "VNM", "Vietnam South": "VNM", "Vietnam": "VNM", "Yemen North": "YEM", "Yemen South": "YEM", "Yemen": "YEM",
    "Yugoslavia": "YUG", "Serbia and Montenegro": "YUG", "Serbia": "SRB", "Czechoslovakia": "CSK", "Czech Republic": "CZE",
    "Slovak Republic": "SVK", "Myanmar (Burma)": "MMR", "Myanmar": "MMR", "Burma": "MMR", "Iran": "IRN", "Syria": "SYR", "Laos": "LAO",
    "Bosnia": "BIH", "Macedonia": "MKD", "Moldova": "MDA", "Kyrgyzstan": "KGZ", "Tanzania": "TZA", "Gambia": "GMB",
    "East Timor": "TLS", "Timor Leste": "TLS", "Cape Verde": "CPV", "Swaziland": "SWZ", "Sudan-North": "SDN", "Sudan": "SDN",
    "South Sudan": "SSD", "UAE": "ARE", "United Arab Emirates": "ARE", "Taiwan": "TWN", "Bolivia": "BOL", "Venezuela": "VEN",
    "Dominican Rep": "DOM", "Dominican Republic": "DOM", "Central African Republic": "CAF", "Central African Rep": "CAF",
    "Guinea-Bissau": "GNB", "Equatorial Guinea": "GNQ", "Papua New Guinea": "PNG", "Trinidad and Tobago": "TTO",
    "Trinidad": "TTO", "Solomon Islands": "SLB", "Ethiopia": "ETH", "Pakistan": "PAK", "Sri Lanka": "LKA", "Belarus": "BLR",
    "Kosovo": None, "Montenegro": "MNE", "Bhutan": None, "Qatar": "QAT", "Libya": "LBY", "Egypt": "EGY", "Lebanon": "LBN",
    "South Vietnam": "VNM",
}
iso_by_norm = {norm(v): k for k, v in mad_names.items()}
cross = {}
for c, nm in names.items():
    cross[c] = None if (nm in MANUAL and MANUAL[nm] is None) else MANUAL.get(nm, iso_by_norm.get(norm(nm)))

# ---- Archigos 4.1: the leader in office on 31 December of the year before, and how that leader came in
TO_COW = {364: 365, 769: 770, 818: 816, 626: 625, 529: 530, 342: 345, 347: 345, 525: 626, 679: 678}
A = pd.read_stata(ARC, convert_categoricals=True)
A["s"] = pd.to_datetime(A["startdate"], errors="coerce"); A["e"] = pd.to_datetime(A["enddate"], errors="coerce")
spells = {}
for r in A.itertuples():
    spells.setdefault(int(r.ccode), []).append((r.s, r.e, str(r.entry).strip()))


def incumbent(c, y):
    d = pd.Timestamp(year=y, month=12, day=31)
    inc = [x for x in spells.get(TO_COW.get(c, c), []) if pd.notna(x[0]) and x[0] <= d and (pd.isna(x[1]) or x[1] >= d)]
    if not inc:
        return None, None
    s, e, entry = sorted(inc, key=lambda x: x[0])[-1]
    return entry, (d - s).days / 365.25


def cat(e, wide=False):
    if e is None or e < 0:
        return None
    e = int(e)
    if wide:
        return {8: "removable", 7: "removable", 6: "removable", 1: "hereditary", 2: "hereditary", 4: "seized", 5: "seized"}.get(e, "other")
    return {8: "removable", 1: "hereditary", 2: "hereditary", 4: "seized"}.get(e, "other")


rows, no_leader = [], 0
for (c, y), v in pol.items():
    if not (1951 <= y <= 2015):
        continue
    prev = pol.get((c, y - 1))
    if not prev or prev["exrec"] is None or prev["exrec"] < 0 or prev["durable"] is None:
        continue
    entry, tenure = incumbent(c, y - 1)
    if entry is None:
        no_leader += 1
    iso = cross.get(c); g = mad.get((iso, y - 1)) if iso else None
    rows.append({"c": c, "y": y, "cat": cat(prev["exrec"]), "catw": cat(prev["exrec"], True), "durable": prev["durable"], "gdp": g,
                 "entry": entry, "tenure": tenure, "any": pt_any.get((c, y), 0), "succ": pt_succ.get((c, y), 0)})
for r in rows:
    r["irr"] = {"Regular": 0, "Irregular": 1}.get(r["entry"])                    # primary: foreign and unknown left out
    r["irr_fi"] = {"Regular": 0, "Irregular": 1, "Foreign Imposition": 1}.get(r["entry"])  # check 2


def logit(R, ycol, levels, extra, decades=False):
    """levels: office categories in the model (removable the reference) or [] within one category; extra: list of (name, fn)."""
    dec = sorted({(r["y"] // 10) * 10 for r in R})[1:] if decades else []
    nm = ["const"] + levels + [n for n, _ in extra] + [f"d{d}" for d in dec]
    X = np.array([[1.0] + [1.0 if r["k"] == l else 0.0 for l in levels] + [fn(r) for _, fn in extra]
                  + [1.0 if (r["y"] // 10) * 10 == d else 0.0 for d in dec] for r in R])
    y = np.array([r[ycol] for r in R], float); g = np.array([r["c"] for r in R])
    b = np.zeros(X.shape[1])
    for _ in range(200):
        p = 1 / (1 + np.exp(-(X @ b))); W = p * (1 - p)
        step = np.linalg.solve(X.T @ (X * W[:, None]), X.T @ (y - p)); b = b + step
        if np.max(np.abs(step)) < 1e-10:
            break
    p = 1 / (1 + np.exp(-(X @ b))); Hinv = np.linalg.inv(X.T @ (X * (p * (1 - p))[:, None]))
    meat = np.zeros_like(Hinv); G = 0
    for cl in np.unique(g):
        s = X[g == cl].T @ (y[g == cl] - p[g == cl]); meat += np.outer(s, s); G += 1
    n, k = X.shape; V = Hinv @ meat @ Hinv * (G / (G - 1)) * ((n - 1) / (n - k)); se = np.sqrt(np.diag(V))
    out = {"n": int(n), "countries": int(G), "events": int(y.sum())}
    for i, name in enumerate(nm):
        if name.startswith("d") and name[1:].isdigit():
            continue
        out[name] = {"or": float(math.exp(b[i])), "lo": float(math.exp(b[i] - 1.96 * se[i])), "hi": float(math.exp(b[i] + 1.96 * se[i]))}
    return out


LG = ("log_gdp", lambda r: math.log(r["gdp"])); LD = ("log1p_durable", lambda r: math.log1p(r["durable"]))
IRR = ("irregular", lambda r: float(r["irr"])); IRR_FI = ("irregular", lambda r: float(r["irr_fi"]))
TEN = ("log1p_tenure", lambda r: math.log1p(max(r["tenure"], 0.0)))
LV = ["hereditary", "seized", "other"]


def base(irrcol="irr", catcol="cat"):
    R = [dict(r, k=r[catcol]) for r in rows if r["gdp"] and r[catcol] and r[irrcol] is not None]
    return R


R = base()
counts = {}
for k in ["removable"] + LV:
    for e, lab in ((0, "regular"), (1, "irregular")):
        sub = [r for r in R if r["k"] == k and r["irr"] == e]
        counts[f"{k}_{lab}"] = {"years": len(sub), "attempts": sum(r["any"] for r in sub), "successes": sum(r["succ"] for r in sub)}
res = {
    "coverage": {"panel_rows_1951_2015": len(rows), "no_leader_found": no_leader,
                 "entry_counts": {e: sum(1 for r in rows if r["entry"] == e) for e in ("Regular", "Irregular", "Foreign Imposition", "Unknown")},
                 "primary_rows": len(R)},
    "counts": counts,
    "model_A_without_entry": logit(R, "any", LV, [LG, LD]),
    "model_B_primary": logit(R, "any", LV, [IRR, LG, LD]),
    "within": {k: logit([r for r in R if r["k"] == k], "any", [], [IRR, LG, LD]) for k in LV},
    "check1_decades": logit(R, "any", LV, [IRR, LG, LD], decades=True),
    "check2_foreign_as_not_settled": logit(base("irr_fi"), "any", LV, [IRR_FI, LG, LD]),
    "check3_successful_only": logit(R, "succ", LV, [IRR, LG, LD]),
    "check4_wide_categories": logit(base("irr", "catw"), "any", LV, [IRR, LG, LD]),
    "check5_tenure": logit([r for r in R if r["tenure"] is not None], "any", LV, [IRR, LG, LD, TEN]),
}
json.dump(res, open(OUT, "w"), indent=1)
print(json.dumps(res["coverage"]))
