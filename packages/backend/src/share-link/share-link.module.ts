import { Module } from '@nestjs/common';
import { ShareLinkController } from './share-link.controller';
import { ShareLinkPreviewController } from './share-link-preview.controller';
import { ShareLinkService } from './share-link.service';
import { PrismaService } from 'src/database/prisma.service';
import { FileModule } from '../file/file.module';

@Module({
  imports: [FileModule],
  controllers: [ShareLinkController, ShareLinkPreviewController],
  providers: [ShareLinkService, PrismaService],
  exports: [ShareLinkService],
})
export class ShareLinkModule {}
