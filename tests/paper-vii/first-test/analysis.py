"""Paper VII, H1: removable offices are defended less. Runs the plan fixed at 17:43 on 13 December 2026 (plan.md).
Usage: python3 -I analysis.py POLITY_CSV POWELL_THYNE_TXT ARCHIGOS_CSV MADDISON_CSV OUT_JSON
Reads the data only from the paths given; writes the results to OUT_JSON and a country-name crosswalk report beside it."""
import csv, json, math, sys, re, unicodedata
import numpy as np

POL, PT, ARC, MAD, OUT = sys.argv[1:6]


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


# ---- Polity IV: one row per country-year (the last if a year is repeated)
pol = {}
names = {}
with open(POL, encoding="utf-8-sig") as f:
    for r in csv.DictReader(f):
        c, y = int(float(r["ccode"])), int(float(r["year"]))
        pol[(c, y)] = {"exrec": num(r["exrec"]), "durable": num(r["durable"]), "country": r["country"].strip()}
        names[c] = r["country"].strip()

# ---- Powell and Thyne: attempts and successes by country-year (Polity code where given)
pt_any, pt_succ, pt_rows, pt_unmatched = {}, {}, 0, []
with open(PT, encoding="utf-8") as f:
    # 13 December, 18:07: the GitHub copy is tab-separated, the official download (pt_20260829.csv) comma-separated;
    # the delimiter is read from the header line. Nothing else in the plan's coding, model or checks changes.
    delim = "\t" if "\t" in f.readline() else ","
    f.seek(0)
    rd = csv.DictReader(f, delimiter=delim)
    for r in rd:
        pt_rows += 1
        c = num(r.get("ccode_polity")) or num(r.get("ccode"))
        c = int(c); y = int(num(r["year"])); k = (c, y)
        pt_any[k] = 1
        if num(r["coup"]) == 2:
            pt_succ[k] = 1
        if k not in pol:
            pt_unmatched.append((r["country"].strip('"'), c, y))

# ---- Archigos: irregular removals by country-year of exit
arc_irr = {}
with open(ARC, encoding="utf-8") as f:
    for r in csv.DictReader(f):
        if r["exit"].strip() == "Irregular" and r["enddate"][:4].isdigit():
            arc_irr[(int(num(r["ccode"])), int(r["enddate"][:4]))] = 1

# ---- Maddison 2023: GDP per person by country name, matched to Polity's names
def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z ]", " ", s); s = re.sub(r"\b(the|of|republic|rep|democratic|dem|people s|peoples|federal|fed|islamic|kingdom|state|states)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


mad, mad_names = {}, {}
with open(MAD, encoding="utf-8") as f:
    for r in csv.DictReader(f):
        g = num(r["gdp_per_capita"])
        mad_names[r["country_code"]] = r["country"]
        if g:
            mad[(r["country_code"], int(r["year"]))] = g
MANUAL = {  # Polity name -> Maddison ISO3, where names differ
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
    "South Vietnam": "VNM",  # 13 December: Polity5's name for ccode 817 (Polity IV's "Vietnam South"); the only name that differs
}
iso_by_norm = {norm(v): k for k, v in mad_names.items()}
cross, unmatched = {}, []
for c, nm in names.items():
    iso = MANUAL.get(nm, iso_by_norm.get(norm(nm)))
    if nm in MANUAL and MANUAL[nm] is None:
        iso = None
    cross[c] = iso
    if iso is None:
        unmatched.append(nm)

# ---- the panel, 1951 to 2018, everything but the outcome taken from the year before
def cat(e, wide=False):
    if e is None or e < 0:
        return None
    e = int(e)
    if wide:
        return {8: "removable", 7: "removable", 6: "removable", 1: "hereditary", 2: "hereditary", 4: "seized", 5: "seized"}.get(e, "other")
    return {8: "removable", 1: "hereditary", 2: "hereditary", 4: "seized"}.get(e, "other")


rows = []
for (c, y), v in pol.items():
    if not (1951 <= y <= 2018):
        continue
    prev = pol.get((c, y - 1))
    if not prev or prev["exrec"] is None or prev["exrec"] < 0 or prev["durable"] is None:
        continue
    iso = cross.get(c); g = mad.get((iso, y - 1)) if iso else None
    rows.append({"c": c, "y": y, "cat": cat(prev["exrec"]), "catw": cat(prev["exrec"], True), "durable": prev["durable"],
                 "gdp": g, "any": pt_any.get((c, y), 0), "succ": pt_succ.get((c, y), 0), "irr": arc_irr.get((c, y), 0)})


def logit(rows, ycol, catcol="cat", decades=False, maxyear=None):
    R = [r for r in rows if r["gdp"] and r[catcol] and (maxyear is None or r["y"] <= maxyear)]
    levels = ["hereditary", "seized", "other"]
    dec = sorted({(r["y"] // 10) * 10 for r in R})[1:] if decades else []
    names = ["const"] + levels + ["log_gdp", "log1p_durable"] + [f"d{d}" for d in dec]
    X = np.array([[1.0] + [1.0 if r[catcol] == l else 0.0 for l in levels] + [math.log(r["gdp"]), math.log1p(r["durable"])]
                  + [1.0 if (r["y"] // 10) * 10 == d else 0.0 for d in dec] for r in R])
    y = np.array([r[ycol] for r in R], float); g = np.array([r["c"] for r in R])
    b = np.zeros(X.shape[1])
    for _ in range(100):
        p = 1 / (1 + np.exp(-(X @ b))); W = p * (1 - p)
        H = X.T @ (X * W[:, None]); step = np.linalg.solve(H, X.T @ (y - p)); b = b + step
        if np.max(np.abs(step)) < 1e-10:
            break
    p = 1 / (1 + np.exp(-(X @ b))); Hinv = np.linalg.inv(X.T @ (X * (p * (1 - p))[:, None]))
    meat = np.zeros_like(Hinv); G = 0
    for cl in np.unique(g):
        s = X[g == cl].T @ (y[g == cl] - p[g == cl]); meat += np.outer(s, s); G += 1
    n, k = X.shape; V = Hinv @ meat @ Hinv * (G / (G - 1)) * ((n - 1) / (n - k)); se = np.sqrt(np.diag(V))
    out = {"n": int(n), "countries": int(G), "events": int(y.sum()),
           "by_category": {l: {"years": int(sum(1 for r in R if r[catcol] == l)), "events": int(sum(r[ycol] for r in R if r[catcol] == l))}
                           for l in ["removable"] + levels}}
    for i, nm in enumerate(names[:6]):
        out[nm] = {"or": float(math.exp(b[i])), "lo": float(math.exp(b[i] - 1.96 * se[i])), "hi": float(math.exp(b[i] + 1.96 * se[i])),
                   "b": float(b[i]), "se": float(se[i])}
    return out


res = {
    "coverage": {"panel_rows_1951_2018": len(rows), "with_gdp": sum(1 for r in rows if r["gdp"]),
                 "pt_events": pt_rows, "pt_events_not_in_polity": len(pt_unmatched), "pt_unmatched_examples": pt_unmatched[:12],
                 "polity_countries_without_gdp_match": sorted(unmatched)},
    "primary_any_attempt": logit(rows, "any"),
    "check1_decades": logit(rows, "any", decades=True),
    "check2_wide_categories": logit(rows, "any", catcol="catw"),
    "check3_successful_only": logit(rows, "succ"),
    "check4_archigos_irregular_to_2015": logit(rows, "irr", maxyear=2015),
}
json.dump(res, open(OUT, "w"), indent=1)
print(json.dumps(res["coverage"], indent=1)[:1500])
