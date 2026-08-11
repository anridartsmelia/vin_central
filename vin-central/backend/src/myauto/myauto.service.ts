import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { spawn } from 'child_process';
import { MyautoListing } from '../entities/myauto-listing.entity';
import { RunsService } from '../runs/runs.service';

const PER_PAGE = 30; // the API always returns 30; PerPage is ignored

export interface SyncOptions {
  /** Stop after this many pages (safety cap for demos). */
  maxPages?: number;
  /** Incremental: stop once a page yields no new car_ids. */
  incremental?: boolean;
}

@Injectable()
export class MyautoService {
  private readonly logger = new Logger(MyautoService.name);
  private readonly baseUrl: string;
  private readonly delayMs: number;
  private running = false;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
    private readonly runs: RunsService,
    @InjectRepository(MyautoListing) private repo: Repository<MyautoListing>,
  ) {
    this.baseUrl = this.config
      .get<string>('MYAUTO_BASE_URL', 'https://api2.myauto.ge')
      .replace(/\/+$/, '');
    // Be polite to their servers.
    this.delayMs = Number(this.config.get('MYAUTO_DELAY_MS', 350));
  }

  /** Fetch one page of listings from the public API. */
  async fetchPage(page: number): Promise<{ items: any[]; total: number; lastPage: number }> {
    const url = `${this.baseUrl}/ka/products/`;
    try {
      const res = await firstValueFrom(
        this.http.get(url, {
          params: { TypeID: 0, Page: page, SortOrder: 1 },
          headers: { Accept: 'application/json' },
          timeout: 20000,
        }),
      );
      const d = res.data?.data ?? {};
      return {
        items: Array.isArray(d.items) ? d.items : [],
        total: d.meta?.total ?? 0,
        lastPage: d.meta?.last_page ?? 0,
      };
    } catch (e: any) {
      throw new BadGatewayException(`myauto.ge API failed on page ${page}: ${e.message}`);
    }
  }

  private static num(v: any): number | null {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  private static int(v: any): number | null {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  private toEntity(item: any): Partial<MyautoListing> {
    const vin = String(item.vin ?? '').trim();
    return {
      carId: String(item.car_id),
      // myauto masks VINs (e.g. "KMHLR4***********") — keep only the real prefix.
      vinPrefix: vin ? vin.replace(/\*+$/, '').trim() || null : null,
      year: MyautoService.int(item.prod_year),
      make: item.man_name ?? null,
      model: item.model_name ?? null,
      priceUsd: MyautoService.num(item.price_usd),
      predictedPrice: MyautoService.num(item.predicted_price),
      runKm: MyautoService.int(item.car_run_km),
      engineVolume: MyautoService.int(item.engine_volume),
      hp: MyautoService.int(item.hp),
      customsPassed: item.customs_passed ?? null,
      isAuction: item.is_auction ?? null,
      dealerTitle: item.dealer_title ?? null,
      orderDate: item.order_date ?? null,
      url: `https://myauto.ge/ka/pr/${item.car_id}`,
      raw: item,
    };
  }

  /** Upsert a page of items; returns how many were new. */
  private async saveItems(items: any[]): Promise<number> {
    let created = 0;
    for (const item of items) {
      const row = this.toEntity(item);
      const existing = await this.repo.findOneBy({ carId: row.carId! });
      if (!existing) created++;
      await this.repo.save({ ...(existing ?? {}), ...row });
    }
    return created;
  }

  /**
   * Sync listings from myauto.ge.
   * Incremental (default): walks newest-first and stops when a page adds nothing new.
   */
  async sync(opts: SyncOptions = {}) {
    if (this.running) {
      return { started: false, message: 'A myauto sync is already running.' };
    }
    const incremental = opts.incremental !== false;
    const maxPages = Math.max(1, Number(opts.maxPages ?? (incremental ? 20 : 4000)));
    this.running = true;
    const run = await this.runs.start('sync_myauto', null);

    let pages = 0;
    let seen = 0;
    let created = 0;
    let total = 0;
    try {
      const first = await this.fetchPage(1);
      total = first.total;
      const lastPage = Math.min(first.lastPage || 1, maxPages);

      for (let page = 1; page <= lastPage; page++) {
        const { items } = page === 1 ? first : await this.fetchPage(page);
        if (!items.length) break;
        const newOnes = await this.saveItems(items);
        pages++;
        seen += items.length;
        created += newOnes;
        // Incremental: once a whole page is already known, we've caught up.
        if (incremental && newOnes === 0 && page > 1) {
          this.logger.log(`Caught up at page ${page} — stopping.`);
          break;
        }
        if (page < lastPage) await new Promise((r) => setTimeout(r, this.delayMs));
      }

      const details = { pages, seen, created, catalogueTotal: total, incremental };
      await this.runs.finish(run, 'success', `${created} new / ${seen} seen`, details);
      return { started: true, ...details };
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err), { pages, seen, created });
      throw err;
    } finally {
      this.running = false;
    }
  }

  /**
   * Ingest the newest myauto_listings_*.json produced by rad/myauto_scraper.py.
   * This is the working path: the API itself is Cloudflare-challenged for
   * server-side clients, so collection happens in a real browser and the
   * backend loads the result.
   */
  async ingestLatest() {
    const run = await this.runs.start('sync_myauto', null);
    try {
      const radDir = this.config.get<string>('RAD_DIR', '');
      const dir = path.join(radDir, 'data');
      if (!radDir || !fs.existsSync(dir)) {
        throw new Error(`RAD_DIR/data not found (${dir}).`);
      }
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith('myauto_listings_') && f.endsWith('.json'))
        .sort();
      const latest = files[files.length - 1];
      if (!latest) throw new Error('No myauto_listings_*.json found — run the scraper first.');

      const payload = JSON.parse(fs.readFileSync(path.join(dir, latest), 'utf8'));
      const items: any[] = Array.isArray(payload.items) ? payload.items : [];
      const created = await this.saveItems(items);
      const details = {
        file: latest,
        seen: items.length,
        created,
        updated: items.length - created,
        catalogueTotal: payload.catalogue_total ?? null,
      };
      await this.runs.finish(run, 'success', `${created} new / ${items.length} in file`, details);
      return details;
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err));
      throw err;
    }
  }

  /**
   * Collect NEW listings only: hand the scraper the car_ids we already have,
   * it walks newest-first and stops as soon as a page has nothing new, then we
   * ingest whatever it found. This is what the frontend button calls.
   */
  async collectNew(maxPages = 40) {
    if (this.running) return { started: false, message: 'A myauto run is already in progress.' };
    this.running = true;
    const run = await this.runs.start('sync_myauto', null);
    const started = Date.now();
    try {
      const radDir = this.config.get<string>('RAD_DIR', '');
      if (!radDir || !fs.existsSync(radDir)) throw new Error(`RAD_DIR not found (${radDir}).`);

      // Pass the ids we already store so the scraper can stop early.
      const rows = await this.repo.find({ select: { carId: true } });
      const knownPath = path.join(os.tmpdir(), `myauto_known_${Date.now()}.json`);
      fs.writeFileSync(knownPath, JSON.stringify(rows.map((r) => Number(r.carId))));

      const file = await this.runScraper(radDir, maxPages, knownPath);
      fs.unlinkSync(knownPath);

      const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
      const items: any[] = Array.isArray(payload.items) ? payload.items : [];
      const created = await this.saveItems(items);
      const details = {
        newListings: created,
        fetched: items.length,
        pagesScanned: payload.pages ?? 0,
        catalogueTotal: payload.catalogue_total ?? null,
        seconds: Math.round((Date.now() - started) / 1000),
      };
      await this.runs.finish(run, 'success', `${created} new listing(s)`, details);
      return { started: true, ...details };
    } catch (err: any) {
      await this.runs.finish(run, 'error', err?.message ?? String(err));
      throw new BadGatewayException(`myauto collection failed: ${err.message}`);
    } finally {
      this.running = false;
    }
  }

  /** Spawn the Playwright collector; resolves with the JSON file it wrote. */
  private runScraper(radDir: string, maxPages: number, knownPath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const python = path.join(radDir, '.venv', 'bin', 'python');
      const script = path.join(radDir, 'myauto_scraper.py');
      if (!fs.existsSync(python)) return reject(new Error(`Python venv not found at ${python}`));
      if (!fs.existsSync(script)) return reject(new Error(`Scraper not found at ${script}`));

      const dir = path.join(radDir, 'data');
      const before = new Set(
        fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('myauto_listings_')) : [],
      );

      const child = spawn(
        python,
        [script, '--pages', String(maxPages), '--known', knownPath],
        { cwd: radDir, env: { ...process.env, HEADLESS: 'true' } },
      );
      let out = '';
      child.stdout.on('data', (d) => (out += d.toString()));
      child.stderr.on('data', (d) => (out += d.toString()));
      child.on('close', (code) => {
        if (code !== 0) {
          const m = out.match(/ERROR:\s*(.+)/);
          return reject(new Error(m ? m[1].trim() : `scraper exited ${code}`));
        }
        const after = fs
          .readdirSync(dir)
          .filter((f) => f.startsWith('myauto_listings_') && !before.has(f))
          .sort();
        const latest = after[after.length - 1];
        if (!latest) return reject(new Error('Scraper produced no output file.'));
        resolve(path.join(dir, latest));
      });
      child.on('error', reject);
    });
  }

  /** Aggregates for the dashboard charts. */
  async analytics() {
    const topMakes = await this.repo
      .createQueryBuilder('m')
      .select('m.make', 'make')
      .addSelect('COUNT(*)', 'count')
      .addSelect('ROUND(AVG(m.price_usd))', 'avgPrice')
      .where('m.make IS NOT NULL')
      .groupBy('m.make')
      .orderBy('COUNT(*)', 'DESC')
      .limit(8)
      .getRawMany();

    const byYear = await this.repo
      .createQueryBuilder('m')
      .select('m.year', 'year')
      .addSelect('COUNT(*)', 'count')
      .where('m.year IS NOT NULL AND m.year >= 1990')
      .groupBy('m.year')
      .orderBy('m.year', 'ASC')
      .getRawMany();

    const priceBands = await this.repo.query(`
      SELECT band, COUNT(*)::int AS count FROM (
        SELECT CASE
          WHEN price_usd < 5000 THEN '< $5k'
          WHEN price_usd < 10000 THEN '$5–10k'
          WHEN price_usd < 20000 THEN '$10–20k'
          WHEN price_usd < 40000 THEN '$20–40k'
          ELSE '$40k+' END AS band
        FROM myauto_listings WHERE price_usd IS NOT NULL AND price_usd > 100
      ) t GROUP BY band`);

    const deals = await this.repo
      .createQueryBuilder('m')
      .where('m.price_usd > 500 AND m.predicted_price > 0 AND m.price_usd < m.predicted_price')
      .orderBy('(m.predicted_price - m.price_usd)', 'DESC')
      .limit(5)
      .getMany();

    return {
      topMakes: topMakes.map((r) => ({ make: r.make, count: Number(r.count), avgPrice: Number(r.avgPrice) })),
      byYear: byYear.map((r) => ({ year: Number(r.year), count: Number(r.count) })),
      priceBands,
      deals: deals.map((d) => ({
        carId: d.carId, year: d.year, make: d.make, model: d.model,
        priceUsd: Number(d.priceUsd), predictedPrice: Number(d.predictedPrice), url: d.url,
      })),
    };
  }

  /** One listing with every stored field + derived photo URLs. */
  async getOne(carId: string) {
    const row = await this.repo.findOneBy({ carId: String(carId) });
    if (!row) return null;
    const raw: any = row.raw ?? {};
    const photos: string[] = [];
    const dir = String(raw.photo ?? '');
    const n = Number(raw.pic_number ?? 0);
    const ver = raw.photo_ver ?? 1;
    if (dir && n > 0) {
      for (let i = 1; i <= Math.min(n, 30); i++) {
        photos.push(`https://static.my.ge/myauto/photos/${dir}/large/${row.carId}_${i}.jpg?v=${ver}`);
      }
    }
    return { ...row, photos };
  }

  async stats() {
    const stored = await this.repo.count();
    const withVinPrefix = await this.repo
      .createQueryBuilder('m')
      .where("m.vin_prefix IS NOT NULL AND m.vin_prefix <> ''")
      .getCount();
    // The direct API is Cloudflare-challenged from the server, so take the
    // catalogue size reported by the most recent successful collection run.
    let catalogueTotal: number | null = null;
    let lastRunAt: Date | null = null;
    const last = await this.runs.list(50);
    const hit = last.find(
      (r) => r.source === 'sync_myauto' && r.status === 'success' && (r.details as any)?.catalogueTotal,
    );
    if (hit) {
      catalogueTotal = Number((hit.details as any).catalogueTotal) || null;
      lastRunAt = hit.startedAt;
    }
    return { stored, withVinPrefix, catalogueTotal, lastRunAt };
  }

  /** Build the CDN thumbnail URL from the raw photo fields. */
  private static thumb(raw: any, carId: string, size: 'thumbs' | 'large' = 'thumbs'): string | null {
    const dir = String(raw?.photo ?? '');
    if (!dir || !Number(raw?.pic_number)) return null;
    const ver = raw?.photo_ver ?? 1;
    return `https://static.my.ge/myauto/photos/${dir}/${size}/${carId}_1.jpg?v=${ver}`;
  }

  list(search: string | undefined, page = 1, pageSize = 25) {
    const qb = this.repo.createQueryBuilder('m');
    if (search?.trim()) {
      const term = `%${search.trim().toUpperCase()}%`;
      qb.where(
        'UPPER(m.make) LIKE :term OR UPPER(m.model) LIKE :term OR UPPER(m.vin_prefix) LIKE :term',
        { term },
      );
    }
    return qb
      .orderBy('m.order_date', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount()
      .then(([rows, total]) => ({
        items: rows.map((m) => {
          const raw: any = m.raw ?? {};
          return {
            carId: m.carId, vinPrefix: m.vinPrefix, year: m.year, make: m.make, model: m.model,
            priceUsd: m.priceUsd, predictedPrice: m.predictedPrice, runKm: m.runKm,
            engineVolume: m.engineVolume, hp: m.hp, customsPassed: m.customsPassed,
            dealerTitle: m.dealerTitle, orderDate: m.orderDate, url: m.url,
            thumbnail: MyautoService.thumb(raw, m.carId),
            photoCount: Number(raw.pic_number) || 0,
            fuelTypeId: raw.fuel_type_id ?? null,
            gearTypeId: raw.gear_type_id ?? null,
            views: Number(raw.views) || 0,
            forRent: !!raw.for_rent,
          };
        }),
        total, page, pageSize,
      }));
  }
}
