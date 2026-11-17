import { Controller, Get, Param, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../auth/decorators';
import { DealersService } from './dealers.service';
import { QueryValue } from './dealers.query';

/**
 * Dealer intelligence (Georgia only), read-only.
 *
 * Internal: real dealer names, managers only. The global JwtAuthGuard already
 * requires a login for every route; @Roles below makes the readable roles
 * explicit. Nothing here writes — the tables come from the Python pipeline.
 *
 * Every response carries `available`. When the pipeline has not produced the
 * tables yet the answer is 200 with {available:false, reason, ...empty shape}
 * so the interface can say "not computed yet" instead of failing.
 *
 * Shapes (all additive over the contract):
 *   GET /api/dealers?search=&city=&status=&segment=&manager=&sort=&page=&size=
 *       -> {available, items:[{dealer_id,name,city,status,segment,score,score_label,
 *           last_buy,buys_90d,buys_365d}], total, page, size, sort}
 *       search matches name, dealer_id or city (case-insensitive substring);
 *       city/status/segment/manager accept a comma list or repeated params;
 *       sort: score|name|dealer_id|city|status|segment|last_buy|first_buy|
 *             registered_at|buys_90d|buys_365d, "-x" or "x:desc" for descending,
 *             comma-separated for several keys; default "-score"; nulls last.
 *       page is 1-based; size default 50, max 200.
 *   GET /api/dealers/meta -> {available, computed_at, n_dealers, status_counts,
 *       segments:[{segment,name_en,name_ka,n_dealers}], cities:[{city,n}],
 *       managers:[{manager,n}], eval_summary:{run_id,computed_at,methods:[{method,metrics}]}|null,
 *       lots_as_of:{computed_at,n_lots,n_dealers,first_sale,last_sale}|null}
 *   GET /api/dealers/segments -> {available, items:[dealer_segments row + live:{n_profiles,by_status}]}
 *   GET /api/dealers/eval -> {available, latest:{run_id,computed_at,methods}|null, items:[recsys_eval rows]}
 *   GET /api/dealers/units/:unit -> {available, unit, rating:unit_ratings row|null,
 *       rank:{position,of}|null, who_buys:{dealers_with_unit_in_top_units, by_segment,
 *       by_status, recommended_to:[{kind,n_dealers}], lots_this_week:{n_lots,n_dealers}},
 *       outcomes:{n_sales,rating,raw_margin,days_to_sell,crowding,margin_note},
 *       related:{same_model, same_make, co_bought:[{unit,n_dealers}]}}   (404 if unknown)
 *   GET /api/dealers/:id -> {available, ...dealer_profiles row incl. profile jsonb}  (404 if unknown)
 *   GET /api/dealers/:id/recommendations -> {available, dealer_id, computed_at, items:[rows by rank]}
 *   GET /api/dealers/:id/lots -> {available, dealer_id, lots_as_of, items:[rows by rank]}
 *   GET /api/dealers/:id/brief -> {available, dealer_id, brief: dealer_briefs row|null}
 *
 * Dates are 'YYYY-MM-DD', timestamps ISO-8601, numerics JSON numbers.
 * The id lookup is exact first, then case-insensitive ("ge1319" finds GE1319).
 */
/** D7 (plan 3): staff logins are visible to admin and superadmin only. */
const seesManagers = (u?: AuthUser) => !!u && (u.role === 'admin' || u.role === 'superadmin');

/** Drop every manager_login key (also inside the profile jsonb) from an answer for a role below admin. */
function stripManagers<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripManagers) as unknown as T;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (k !== 'manager_login') out[k] = stripManagers(x);
    return out as T;
  }
  return v;
}

@Controller('dealers')
@Roles('superadmin', 'admin', 'expert')
export class DealersController {
  constructor(private readonly dealers: DealersService) {}

  @Get()
  list(
    @Query('search') search?: QueryValue,
    @Query('city') city?: QueryValue,
    @Query('status') status?: QueryValue,
    @Query('segment') segment?: QueryValue,
    @Query('manager') manager?: QueryValue,
    @Query('sort') sort?: QueryValue,
    @Query('page') page?: QueryValue,
    @Query('size') size?: QueryValue,
    @CurrentUser() user?: AuthUser,
  ) {
    // D7: a role below admin cannot filter by (and so probe for) a staff login.
    if (!seesManagers(user)) manager = undefined;
    return this.dealers.list({ search, city, status, segment, manager, sort, page, size });
  }

  // Fixed paths are declared before ":id" so they are never read as a dealer id.
  @Get('meta')
  async meta(@CurrentUser() user?: AuthUser) {
    const m = await this.dealers.meta();
    return seesManagers(user) ? m : { ...stripManagers(m), managers: [] };
  }

  @Get('segments')
  segments() {
    return this.dealers.segments();
  }

  @Get('eval')
  evaluation() {
    return this.dealers.evaluation();
  }

  @Get('units/:unit')
  unit(@Param('unit') unit: string) {
    return this.dealers.unit(unit);
  }

  @Get(':id')
  async profile(@Param('id') id: string, @CurrentUser() user?: AuthUser) {
    const p = await this.dealers.profile(id);
    return seesManagers(user) ? p : stripManagers(p);
  }

  @Get(':id/recommendations')
  recommendations(@Param('id') id: string) {
    return this.dealers.recommendations(id);
  }

  @Get(':id/lots')
  lots(@Param('id') id: string) {
    return this.dealers.lots(id);
  }

  @Get(':id/brief')
  async brief(@Param('id') id: string, @CurrentUser() user?: AuthUser) {
    const b = await this.dealers.brief(id);
    return seesManagers(user) ? b : stripManagers(b);
  }
}
