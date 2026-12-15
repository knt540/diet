"""日本食品標準成分表（八訂）増補2023年 の Excel（第2章データ）から data/foods.json を作る。
使い方: python -I tools/build_foods.py data-src/mext_2023_ch2.xlsx data/foods.json
出力: {"source":..., "cols":[...], "foods":[[番号, 食品群, 名前, kcal, P, F, C], ...]}  値は可食部100gあたり
"""
import sys, json, re, openpyxl

SRC_NOTE = "日本食品標準成分表（八訂）増補2023年から引用"
COL = {"group": 0, "id": 1, "name": 3, "kcal": 6, "prot": 9, "fat": 12, "carb": 20}

def val(v):
    if v is None: return None
    s = str(v).strip().strip("()（）")
    if s in ("", "-", "*"): return None
    if s.lower() == "tr": return 0
    try: return round(float(s), 1)
    except ValueError: return None

def clean_name(s):
    s = str(s).replace("　", " ")
    s = re.sub(r"\s+", " ", s).strip()
    return s

def main(src, out):
    ws = openpyxl.load_workbook(src, read_only=True, data_only=True).worksheets[0]
    foods = []
    for row in ws.iter_rows(min_row=13, values_only=True):
        fid = row[COL["id"]]
        if not fid or not re.fullmatch(r"\d{5}", str(fid)): continue
        kcal = val(row[COL["kcal"]])
        if kcal is None: continue
        foods.append([str(fid), int(row[COL["group"]]), clean_name(row[COL["name"]]),
                      int(round(kcal)), val(row[COL["prot"]]), val(row[COL["fat"]]), val(row[COL["carb"]])])
    data = {"source": SRC_NOTE, "unit": "可食部100gあたり",
            "cols": ["id", "group", "name", "kcal", "p", "f", "c"], "foods": foods}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(len(foods), "foods ->", out)

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
