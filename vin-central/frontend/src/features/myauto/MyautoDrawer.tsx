import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { Drawer } from '../../ui/Drawer';
import { Lightbox } from '../../ui/Lightbox';
import { ExtLink } from '../../ui/icons';

/** Field groups so 121 raw fields read as something sensible. */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Vehicle', keys: ['car_id','man_name','model_name','prod_year','prod_month','vin','category_id','vehicle_type','trim_id'] },
  { title: 'Price', keys: ['price','price_usd','currency_id','predicted_price','pred_min_price','pred_max_price','pred_first_breakpoint','pred_second_breakpoint','has_predicted_price','first_deposit','price_value'] },
  { title: 'Engine & drivetrain', keys: ['engine_volume','cylinders','hp','fuel_type_id','gear_type_id','drive_type_id','has_turbo','has_catalyst','driving_range','element_volume'] },
  { title: 'Condition & history', keys: ['car_run','car_run_km','car_run_dim','customs_passed','tech_inspection','condition_type_id','primary_damage_type','secondary_damage_type','is_auction','auction','auction_has_key','checked','inspected_in_greenway'] },
  { title: 'Body & interior', keys: ['color_id','saloon_color_id','saloon_material_id','door_type_id','right_wheel','hatch','trunk','windshield','has_third_row_seats','prom_color'] },
  { title: 'Equipment', keys: ['airbags','abs','esd','el_windows','conditioner','climat_control','leather','disks','nav_system','central_lock','alarm','board_comp','hydraulics','chair_warming','obstacle_indicator','back_camera','has360','special_persons','el_starter','start_stop','hdd','comfort_features'] },
  { title: 'Seller & location', keys: ['user_id','user_type','client_name','client_phone','dealer_user_id','dealerId','dealer_title','active_ads','has_logo','logo_ver','location_id','parent_loc_id','map_lat','map_long','map_title','zoom'] },
  { title: 'Rental', keys: ['for_rent','rent_daily','rent_purchase','rent_insured','rent_driver','rent_car_id','is_from_rent'] },
  { title: 'Listing meta', keys: ['status_id','order_date','order_number','views','daily_views','paid_add','is_payd','stickers','changable','photo','pic_number','photo_ver','video_url','car_desc','lang_type_id','license_number','words_checked','checked_for_duplicates','tmp','hours_used'] },
];

const label = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const show = (v: any) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

export function MyautoDrawer({ carId, onClose }: { carId: string; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setData(null); setErr(null);
    api.myautoOne(carId).then(setData).catch((e) => setErr(e.message));
  }, [carId]);

  const raw: Record<string, any> = data?.raw ?? {};
  const photos: string[] = data?.photos ?? [];
  const grouped = new Set(GROUPS.flatMap((g) => g.keys));
  const leftovers = Object.keys(raw).filter((k) => !grouped.has(k));

  return (
    <Drawer
      title={data ? `${raw.prod_year ?? ''} ${raw.man_name ?? ''} ${raw.model_name ?? ''}`.trim() || 'Listing' : 'Loading…'}
      subtitle={<span className="mono">car_id {carId}</span>}
      onClose={onClose}
    >
      {err && <div className="empty">{err}</div>}
      {!data && !err && <div className="empty"><span className="spin" /> Loading…</div>}

      {data && (
        <>
          {photos.length > 0 && (
            <div className="block">
              <h4>Photos <span className="muted">· {photos.length}</span></h4>
              <div className="photos">
                {photos.slice(0, 9).map((p, i) => (
                  <img key={i} src={p} alt="" loading="lazy" style={{ cursor: 'zoom-in' }}
                    onClick={() => setLightbox(i)} />
                ))}
              </div>
            </div>
          )}

          {data.url && (
            <div className="block">
              <a className="btn btn-primary btn-block" href={data.url} target="_blank" rel="noreferrer">
                <ExtLink size={15} /> Open on myauto.ge
              </a>
            </div>
          )}

          {raw.car_desc && (
            <div className="block">
              <h4>Description</h4>
              <p style={{ margin: 0, fontSize: 13, whiteSpace: 'pre-wrap' }}>{raw.car_desc}</p>
            </div>
          )}

          {GROUPS.map((g) => {
            const rows = g.keys.map((k) => [k, show(raw[k])] as const).filter(([, v]) => v !== null);
            if (!rows.length) return null;
            return (
              <div className="block" key={g.title}>
                <h4>{g.title}</h4>
                <dl className="facts">
                  {rows.map(([k, v]) => (
                    <div key={k} style={{ display: 'contents' }}>
                      <dt>{label(k)}</dt><dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}

          <div className="block">
            <h4>
              All raw fields <span className="muted">· {Object.keys(raw).length}</span>
            </h4>
            <button className="btn ghost btn-block" onClick={() => setShowAll((s) => !s)}>
              {showAll ? 'Hide' : 'Show'} every field{leftovers.length ? ` (${leftovers.length} ungrouped)` : ''}
            </button>
            {showAll && (
              <dl className="facts" style={{ marginTop: 12 }}>
                {Object.keys(raw).sort().map((k) => (
                  <div key={k} style={{ display: 'contents' }}>
                    <dt className="mono" style={{ fontSize: 11 }}>{k}</dt>
                    <dd style={{ wordBreak: 'break-word' }}>{show(raw[k]) ?? <span className="muted">—</span>}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </>
      )}

      {lightbox !== null && photos.length > 0 && (
        <Lightbox images={photos} index={lightbox} onClose={() => setLightbox(null)} />
      )}
    </Drawer>
  );
}
