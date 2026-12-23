import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { FontController } from './font.controller';
import { ImageController } from './image.controller';
import { ImageService } from './image.service';
import { imageConfig } from './image.config';

@Module({
  imports: [ConfigModule.forFeature(imageConfig)],
  controllers: [ImageController, FontController],
  providers: [ImageService],
  exports: [ImageService],
})
export class ImageModule {}
