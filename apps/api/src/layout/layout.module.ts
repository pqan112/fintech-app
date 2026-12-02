import { Module } from '@nestjs/common';
import { LayoutController } from './layout.controller.js';

@Module({ controllers: [LayoutController] })
export class LayoutModule {}
