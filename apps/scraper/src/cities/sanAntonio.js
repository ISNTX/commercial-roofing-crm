// San Antonio building permits, from the City of San Antonio's open data
// portal (CKAN datastore, no key needed). Ported from the permit scraper in
// ISNTX/Txroofrepair and narrowed to permits that mean roof work.
//
// Every lead is a real issued permit: address, issue date, permit number and
// the permit's primary contact come straight from the record. Nothing is
// estimated or filled in; a missing valuation stays null.

const API_URL = "https://data.sanantonio.gov/api/3/action/datastore_search";
const RESOURCE_ID = "c21106f9-3ef5-4f3a-8604-f992b4db7512";

// Permit type in the city's data -> project_type on the lead.
export const ROOF_PERMIT_TYPES = {
  "Re-Roof Permit": "reroof",
  "Res New Building Permit": "new_construction",
  "Comm New Building Permit": "new_construction",
  "Comm Remodel Permit": "commercial_remodel",
  "Home Addition Permit": "addition",
  "Solar - Photovoltaic Permit": "solar",
};

const LOOKBACK_DAYS = Number(process.env.SAN_ANTONIO_LOOKBACK_DAYS || 14);
const PAGE_LIMIT = 1000;

function parseNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/[$,]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseCoord(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function permitToLead(record) {
  const permitType = record["PERMIT TYPE"];
  const address = String(record["ADDRESS"] || "").trim();
  const zip = address.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] ?? null;
  return {
    project_type: ROOF_PERMIT_TYPES[permitType] ?? "permit",
    project_value_estimate: parseNumber(record["DECLARED VALUATION"]),
    address,
    city: "San Antonio",
    zip,
    contact_name: record["PRIMARY CONTACT"] || null,
    contact_phone: null,
    contact_email: null,
    permit_url: null,
    raw_data: {
      source: "data.sanantonio.gov",
      resource_id: RESOURCE_ID,
      permit_number: record["PERMIT #"],
      permit_type: permitType,
      work_type: record["WORK TYPE"],
      project_name: record["PROJECT NAME"],
      date_issued: record["DATE ISSUED"],
      date_submitted: record["DATE SUBMITTED"],
      area_sf: parseNumber(record["AREA (SF)"]),
      lon: parseCoord(record["X_COORD"]),
      lat: parseCoord(record["Y_COORD"]),
      council_district: record["CD"],
    },
  };
}

async function fetchPermitType(permitType, fetchImpl) {
  const url = new URL(API_URL);
  url.searchParams.set("resource_id", RESOURCE_ID);
  url.searchParams.set("filters", JSON.stringify({ "PERMIT TYPE": permitType }));
  url.searchParams.set("sort", "_id desc");
  url.searchParams.set("limit", String(PAGE_LIMIT));
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`San Antonio permits API returned ${res.status} for ${permitType}`);
  const body = await res.json();
  if (!body.success || !Array.isArray(body.result?.records)) {
    throw new Error(`San Antonio permits API returned an unexpected body for ${permitType}`);
  }
  return body.result.records;
}

export async function scrapeSanAntonio({ fetchImpl = fetch, now = new Date(), lookbackDays = LOOKBACK_DAYS } = {}) {
  const since = new Date(now.getTime() - lookbackDays * 86400000).toISOString().slice(0, 10);
  const leads = [];
  for (const permitType of Object.keys(ROOF_PERMIT_TYPES)) {
    const records = await fetchPermitType(permitType, fetchImpl);
    for (const record of records) {
      const issued = record["DATE ISSUED"];
      if (!issued || issued < since || !record["ADDRESS"]) continue;
      leads.push(permitToLead(record));
    }
  }
  return leads;
}
