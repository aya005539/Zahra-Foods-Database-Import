"""Read the original XLSX without changing it; output typed values for import."""
import datetime
import decimal
import json
import posixpath
import sys
import xml.etree.ElementTree as ET
import zipfile

N = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
DATE_FIELDS = {"received_date", "expiry_date", "schedule_date", "ship_date"}
TIME_FIELDS = {"produced_at", "entered_at", "order_received_at", "logged_at"}
INT_FIELDS = {"line_id", "schedule_id", "order_id"}
EXPECTED = {
    "production_lines": 2, "raw_ingredient_lots": 15, "batch_records": 41,
    "whatsapp_orders": 30, "production_schedule": 26,
    "finished_lots": 12, "finished_lot_batches": 31,
}

with zipfile.ZipFile(sys.argv[1]) as z:
    workbook = ET.fromstring(z.read("xl/workbook.xml"))
    props = workbook.find("s:workbookPr", N)
    epoch = datetime.datetime(1904, 1, 1) if props is not None and props.get("date1904") in ("1", "true") else datetime.datetime(1899, 12, 30)
    strings = []
    if "xl/sharedStrings.xml" in z.namelist():
        strings = ["".join(e.itertext()) for e in ET.fromstring(z.read("xl/sharedStrings.xml"))]
    relations = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    result = {}
    for sheet in workbook.find("s:sheets", N):
        name = sheet.get("name")
        assert name in EXPECTED, f"Unexpected sheet: {name}"
        target = relations[sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")]
        path = target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)
        rows = []
        for row in ET.fromstring(z.read(path)).findall(".//s:sheetData/s:row", N):
            cells = {}
            for c in row:
                assert c.find("s:f", N) is None, "Formula requires explicit review"
                column = 0
                for letter in "".join(x for x in c.get("r") if x.isalpha()):
                    column = column * 26 + ord(letter) - 64
                v = c.find("s:v", N)
                value = None if v is None else v.text
                if c.get("t") == "s":
                    value = strings[int(value)]
                elif c.get("t") == "inlineStr":
                    value = "".join(t.text or "" for t in c.findall(".//s:t", N))
                cells[column - 1] = value
            rows.append(cells)
        headers = [rows[0][i] for i in range(len(rows[0]))]
        records = []
        for row in rows[1:]:
            record = {}
            for i, key in enumerate(headers):
                value = row.get(i)
                if value is not None:
                    if key in DATE_FIELDS | TIME_FIELDS:
                        # Excel binary float residues are rounded to its intended second.
                        seconds = int((decimal.Decimal(value) * 86400).to_integral_value(rounding=decimal.ROUND_HALF_UP))
                        dt = epoch + datetime.timedelta(seconds=seconds)
                        value = dt.date().isoformat() if key in DATE_FIELDS else dt.isoformat(sep=" ")
                    elif key in INT_FIELDS:
                        value = int(value)
                record[key] = value
            records.append(record)
        assert len(records) == EXPECTED[name], (name, len(records))
        result[name] = records
    assert set(result) == set(EXPECTED)
    print(json.dumps(result, ensure_ascii=False))
