import { test } from "node:test";
import assert from "node:assert/strict";
import { scrapeSanAntonio, permitToLead, ROOF_PERMIT_TYPES } from "../src/cities/sanAntonio.js";

const RECORD = {
  "PERMIT TYPE": "Re-Roof Permit",
  "PERMIT #": "REP-ROF-PMT26-35204190",
  "PROJECT NAME": "3210 LETITIA",
  "WORK TYPE": null,
  ADDRESS: "3210 LETITIA, City of San Antonio, TX 78217",
  X_COORD: "-98.4657",
  Y_COORD: "29.523813",
  "DATE SUBMITTED": "2026-12-04",
  "DATE ISSUED": "2026-12-04",
  "DECLARED VALUATION": "$18,500",
  "AREA (SF)": null,
  "PRIMARY CONTACT": "DANIEL J BOES",
  CD: "10",
};

function fakeFetch(recordsByType) {
  const calls = [];
  const impl = async (url) => {
    const type = JSON.parse(url.searchParams.get("filters"))["PERMIT TYPE"];
    calls.push(type);
    return { ok: true, json: async () => ({ success: true, result: { records: recordsByType[type] || [] } }) };
  };
  return { impl, calls };
}

test("a permit becomes a lead with only the data the city published", () => {
  const lead = permitToLead(RECORD);
  assert.equal(lead.project_type, "reroof");
  assert.equal(lead.project_value_estimate, 18500);
  assert.equal(lead.zip, "78217");
  assert.equal(lead.contact_name, "DANIEL J BOES");
  assert.equal(lead.raw_data.permit_number, "REP-ROF-PMT26-35204190");
  assert.equal(lead.raw_data.lon, -98.4657);
  assert.equal(permitToLead({ ...RECORD, "DECLARED VALUATION": null }).project_value_estimate, null);
});

test("queries every roof permit type and keeps only recent issued permits", async () => {
  const { impl, calls } = fakeFetch({
    "Re-Roof Permit": [RECORD, { ...RECORD, "DATE ISSUED": "2026-10-01" }, { ...RECORD, ADDRESS: "" }],
    "Solar - Photovoltaic Permit": [{ ...RECORD, "PERMIT TYPE": "Solar - Photovoltaic Permit" }],
  });
  const leads = await scrapeSanAntonio({ fetchImpl: impl, now: new Date("2026-12-05T12:00:00Z"), lookbackDays: 14 });
  assert.deepEqual(calls, Object.keys(ROOF_PERMIT_TYPES));
  assert.deepEqual(leads.map((l) => l.project_type), ["reroof", "solar"]);
});

test("an API error fails the scrape so the run is retried and recorded", async () => {
  const impl = async () => ({ ok: false, status: 503 });
  await assert.rejects(scrapeSanAntonio({ fetchImpl: impl }), /503/);
});
