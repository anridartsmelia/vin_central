import { FieldKind } from '../entities/vehicle-attribute.entity';

export interface AttrIn {
  name: string;
  value: string;
  unit?: string;
  fieldKind: FieldKind;
}

const S = (v: unknown) => (v == null ? '' : String(v).trim());

function push(out: AttrIn[], name: string, value: unknown, fieldKind: FieldKind, unit?: string) {
  const v = S(value);
  if (v) out.push({ name, value: v, fieldKind, unit });
}

/** NHTSA vPIC flat decode -> authoritative specs. */
export function mapNhtsa(raw: Record<string, any> | null | undefined): AttrIn[] {
  const r = raw ?? {};
  const o: AttrIn[] = [];
  push(o, 'year', r.ModelYear, 'specs');
  push(o, 'make', r.Make, 'specs');
  push(o, 'model', r.Model, 'specs');
  push(o, 'body', r.BodyClass, 'specs');
  push(o, 'fuel', r.FuelTypePrimary, 'specs');
  push(o, 'drive', r.DriveType, 'specs');
  // NHTSA writes up to 9 decimals ('2.998832712'); one decimal is what a reader expects ('3.0 L').
  const disp = Number(r.DisplacementL);
  push(o, 'displacement', r.DisplacementL != null && r.DisplacementL !== '' && Number.isFinite(disp) && disp > 0 ? disp.toFixed(1) : r.DisplacementL, 'specs', 'L');
  push(o, 'plant', r.PlantCity, 'specs');
  push(o, 'manufacturer', r.Manufacturer, 'specs');
  return o;
}

/** API Auctions get-car-vin result array -> uses the first record. */
export function mapApiAuctions(result: any[] | null | undefined): AttrIn[] {
  const c = (result ?? [])[0];
  if (!c) return [];
  const o: AttrIn[] = [];
  push(o, 'year', c.year, 'specs');
  push(o, 'make', c.make, 'specs');
  push(o, 'model', c.model, 'specs');
  push(o, 'body', c.body_style, 'specs');
  push(o, 'fuel', c.fuel, 'specs');
  push(o, 'color', c.color, 'specs');
  push(o, 'mileage', c.odometer, 'market', 'mi');
  push(o, 'primary_damage', c.primary_damage, 'market');
  push(o, 'secondary_damage', c.secondary_damage, 'market');
  push(o, 'title', c.doc_type, 'market');
  push(o, 'auction', c.auction_name, 'market');
  push(o, 'location', c.location, 'market');
  push(o, 'market_value', c.est_retail_value, 'market', 'USD');
  const bid = c.active_bidding?.[0]?.current_bid;
  push(o, 'current_bid', bid, 'market', 'USD');
  return o;
}

/** Copart CSV row. */
export function mapCopart(row: Record<string, string>): AttrIn[] {
  const o: AttrIn[] = [];
  push(o, 'year', row['Year'], 'specs');
  push(o, 'make', row['Make'], 'specs');
  push(o, 'model', row['Model'], 'specs');
  push(o, 'mileage', row['Odometer'], 'market');
  push(o, 'primary_damage', row['Damage description'], 'market');
  push(o, 'title', row['Title code'], 'market');
  push(o, 'current_bid', row['Current bid'], 'market');
  push(o, 'market_value', row['Est. Retail value'], 'market');
  push(o, 'location', row['Sale name'], 'market');
  push(o, 'sale_date', row['Sale date'], 'market');
  return o;
}

/** IAAI CSV row. */
export function mapIaai(row: Record<string, string>): AttrIn[] {
  const o: AttrIn[] = [];
  push(o, 'year', row['Year'], 'specs');
  push(o, 'make', row['Make'], 'specs');
  push(o, 'model', row['Model'], 'specs');
  push(o, 'fuel', row['Fuel Type'], 'specs');
  push(o, 'mileage', row['Odometer'], 'market');
  push(o, 'primary_damage', row['Primary Damage'], 'market');
  push(o, 'secondary_damage', row['Secondary Damage'], 'market');
  push(o, 'title', row['Title/Sale Document'], 'market');
  push(o, 'location', row['Branch Name'], 'market');
  push(o, 'sale_date', row['Auction Date'], 'market');
  return o;
}

/** CarFax: the report itself is the value; treat as history provenance. */
export function mapCarfax(status: string): AttrIn[] {
  return status === 'Success'
    ? [{ name: 'carfax_report', value: 'available', fieldKind: 'history' }]
    : [];
}

/** autohelperbot scrape JSON (characteristics dict + headline). */
export function mapAutohelperbot(data: any): AttrIn[] {
  const o: AttrIn[] = [];
  const ch = (data?.characteristics ?? {}) as Record<string, string>;
  // Parse "2024 Acura Zdx ..." headline for year/make/model.
  const head = S(data?.headline);
  const ym = head.match(/^(\d{4})\s+(\S+)\s+(\S+)/);
  if (ym) {
    push(o, 'year', ym[1], 'specs');
    push(o, 'make', ym[2], 'specs');
    push(o, 'model', ym[3], 'specs');
  }
  push(o, 'mileage', ch['Mileage'], 'market');
  push(o, 'market_value', ch['Market value'], 'market');
  push(o, 'primary_damage', ch['Primary damage'], 'market');
  push(o, 'secondary_damage', ch['Secondary damage'], 'market');
  push(o, 'color', ch['Color'], 'specs');
  push(o, 'body', ch['Body'], 'specs');
  push(o, 'transmission', ch['Transmission'], 'specs');
  push(o, 'fuel', ch['Fuel'], 'specs');
  push(o, 'auction', ch['Auction'], 'market');
  push(o, 'sale_date', ch['Auction Date (UTC)'], 'market');
  push(o, 'cost_of_repair', ch['Cost of repair'], 'market', 'USD');
  return o;
}
