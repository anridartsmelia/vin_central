import { User } from './user.entity';
import { Vehicle } from './vehicle.entity';
import { VehicleAttribute } from './vehicle-attribute.entity';
import { CopartLot } from './copart-lot.entity';
import { IaaiLot } from './iaai-lot.entity';
import { ApiAuctionsRecord } from './apiauctions-record.entity';
import { NhtsaDecode } from './nhtsa-decode.entity';
import { CarfaxReport } from './carfax-report.entity';
import { AutohelperbotRecord } from './autohelperbot-record.entity';
import { CollectionRun } from './collection-run.entity';
import { MyautoListing } from './myauto-listing.entity';
import { GatheringJob } from './gathering-job.entity';
import { VinLookup } from './vin-lookup.entity';
import { AppSetting } from './app-setting.entity';
import { SpendEvent } from './spend-event.entity';
import { DiscoveryCandidate } from './discovery-candidate.entity';
import { ScrapeJob } from './scrape-job.entity';
import { AiAssessment } from './ai-assessment.entity';
import { AiTranslation } from './ai-translation.entity';
import { AssessmentFeedback } from './assessment-feedback.entity';
import { AssessmentReview } from './assessment-review.entity';

/**
 * Single entity registry — used by the running app (app.module.ts) and by the
 * migration CLI (data-source.ts). Keeping one list means generated migrations
 * can never miss an entity the app actually loads.
 */
export const ENTITIES = [
  User,
  Vehicle,
  VehicleAttribute,
  CopartLot,
  IaaiLot,
  ApiAuctionsRecord,
  NhtsaDecode,
  CarfaxReport,
  AutohelperbotRecord,
  CollectionRun,
  MyautoListing,
  GatheringJob,
  VinLookup,
  AppSetting,
  SpendEvent,
  DiscoveryCandidate,
  ScrapeJob,
  AiAssessment,
  AiTranslation,
  AssessmentFeedback,
  AssessmentReview,
];
