"""Convert the checked official files to the csv layout analysis.py reads; values unchanged."""
import csv, sys, warnings
import pandas as pd
from openpyxl import load_workbook
warnings.simplefilter("ignore")
xlsx, mad_out, dta, arc_out = sys.argv[1:5]
ws = load_workbook(xlsx, read_only=True, data_only=True)["Full data"]
it = ws.iter_rows(values_only=True); hdr = [str(h).strip() for h in next(it)]; ix = {h: i for i, h in enumerate(hdr)}
n = 0
with open(mad_out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f); w.writerow(["country_code", "country", "year", "gdp_per_capita", "pop_thousands", "region"])
    for r in it:
        if r[ix["countrycode"]] is None or r[ix["year"]] is None: continue
        g = r[ix["gdppc"]]
        w.writerow([str(r[ix["countrycode"]]).strip(), str(r[ix["country"]]).strip(), int(r[ix["year"]]), "" if g in (None, "") else repr(float(g)), "" if r[ix["pop"]] in (None, "") else r[ix["pop"]], r[ix["region"]]]); n += 1
print("Maddison rows written:", n)
df = pd.read_stata(dta, convert_categoricals=True)
for c in df.columns:
    if str(df[c].dtype) == "category": df[c] = df[c].astype(str)
df.to_csv(arc_out, index=False, encoding="utf-8")
print("Archigos rows written:", len(df), "; irregular exits:", int((df["exit"].astype(str) == "Irregular").sum()))
