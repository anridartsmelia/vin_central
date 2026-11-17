/**
 * Field names as a reader says them (fefix1). The report printed the sources' own field names as labels: NHTSA's
 * "BodyClass", "DisplacementL", "MakeID", "ErrorText", and vin-central's attribute ids "primary_damage",
 * "sale_date", in Georgian too. Every name here is an i18n key (features/report/i18n/report.ka.ts has the Georgian).
 *
 *   label: the words; a field missing here is written out from its id ("PlantCity" -> "Plant city") and marked
 *          English, so it is never shown as a raw id.
 *   HIDDEN: internal numbers of the decoder (ids, error codes, the VIN pattern) that mean nothing to a buyer.
 */

/* i18n:keys */
/** NHTSA vPIC decode fields. */
export const NHTSA_LABEL: Record<string, string> = {
  Make: 'Make', Model: 'Model', ModelYear: 'Model year', Trim: 'Trim', Trim2: 'Trim', Series: 'Series', Series2: 'Series',
  Manufacturer: 'Manufacturer', VehicleType: 'Vehicle type', BodyClass: 'Body type', Doors: 'Doors', Seats: 'Seats',
  SeatRows: 'Rows of seats', DriveType: 'Drive', TransmissionStyle: 'Gearbox', TransmissionSpeeds: 'Gears',
  EngineModel: 'Engine model', EngineCylinders: 'Cylinders', EngineConfiguration: 'Engine layout', EngineHP: 'Engine power (hp)',
  EngineKW: 'Engine power (kW)', DisplacementL: 'Engine size (litres)', DisplacementCC: 'Engine size (cc)',
  FuelTypePrimary: 'Fuel', FuelTypeSecondary: 'Second fuel', ElectrificationLevel: 'Electrification', Turbo: 'Turbo',
  ValveTrainDesign: 'Valve train', GVWR: 'Weight class', PlantCountry: 'Factory country', PlantState: 'Factory state',
  PlantCity: 'Factory city', PlantCompanyName: 'Factory company', SteeringLocation: 'Steering side',
  AirBagLocFront: 'Front airbags', AirBagLocSide: 'Side airbags', AirBagLocCurtain: 'Curtain airbags',
  AirBagLocKnee: 'Knee airbags', SeatBeltsAll: 'Seat belts', OtherRestraintSystemInfo: 'Other restraints',
  ABS: 'Anti-lock brakes', ESC: 'Stability control', TPMS: 'Tyre pressure monitor', WheelSizeFront: 'Front wheel size',
  WheelSizeRear: 'Rear wheel size', BatteryKWh: 'Battery (kWh)', BatteryType: 'Battery type',
  // the short form the report keeps beside the fields
  fuel_type: 'Fuel', body_class: 'Body type', drive_type: 'Drive', plant_country: 'Factory country', displacement_l: 'Engine size (litres)',
};

/** vin-central's attribute ids (the "All recorded attributes" list, the vehicle drawer). */
export const ATTR_LABEL: Record<string, string> = {
  year: 'Year', make: 'Make', model: 'Model', trim: 'Trim', body: 'Body', engine: 'Engine', fuel: 'Fuel', drive: 'Drive',
  transmission: 'Gearbox', mileage: 'Mileage', odometer: 'Mileage', title: 'Title (paperwork)', location: 'Location',
  sale_date: 'Sale date', sale_status: 'Sale result', current_bid: 'Current bid', market_value: 'Market value (auction estimate)',
  primary_damage: 'Main damage', secondary_damage: 'Other damage', cost_of_repair: 'Repair cost (auction estimate)',
  carfax_report: 'CarFax report', displacement: 'Engine (litres)', cylinders: 'Cylinders', color: 'Colour', keys: 'Keys',
  auction: 'Auction', manufacturer: 'Manufacturer', plant: 'Factory', seller: 'Seller', consignor: 'Seller', lot: 'Lot number',
  vehicle_type: 'Vehicle type', highlights: 'Highlights', run_and_drive: 'Runs and drives',
};
/* i18n:end */

/** Decoder internals: not shown. */
export const NHTSA_HIDDEN = new Set([
  'VIN', 'MakeID', 'ModelID', 'ManufacturerId', 'ErrorCode', 'ErrorText', 'AdditionalErrorText', 'VehicleDescriptor',
  'GVWR_to', 'DisplacementCI', 'SuggestedVIN', 'PossibleValues', 'error_code', 'NCSAMake', 'NCSAModel', 'NCSABodyType',
  'NCSAMapExcApprovedBy', 'NCSAMapExcApprovedOn', 'NCSANote', 'VehicleTypeId', 'BodyClassId',
]);

/** "PlantCity" / "plant_city" -> "Plant city": the id written out, for a field without words yet. */
export function spellOut(id: string): string {
  const words = id.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

/** A field's label: the words when we have them, else the id written out (and `known: false`, so it can be marked). */
export function fieldLabel(id: string, t: (s: string) => string, table: Record<string, string> = ATTR_LABEL): { text: string; known: boolean } {
  const k = table[id];
  return k ? { text: t(k), known: true } : { text: spellOut(id), known: false };
}
