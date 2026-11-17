import { BadRequestException, Controller, Param, Post } from '@nestjs/common';
import { ImportService } from './import.service';
import { Roles } from '../auth/decorators';

/** Admin and above (docs/contracts/access-matrix.md import.source): an expert runs no import. */
@Controller('import')
@Roles('superadmin', 'admin')
export class ImportController {
  constructor(private readonly importer: ImportService) {}

  /** POST /api/import/copart | POST /api/import/iaai */
  @Post(':source')
  run(@Param('source') source: string) {
    if (source === 'copart') return this.importer.importCopart();
    if (source === 'iaai') return this.importer.importIaai();
    throw new BadRequestException(`Unknown import source '${source}' (use copart|iaai).`);
  }
}
