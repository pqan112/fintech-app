import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { LAYOUT_VARIANTS, LayoutVariantSchema, type LayoutDocument } from '@fintech/shared';
import { LAYOUTS } from './layouts.js';

/**
 * Lesson 08: GET /api/layout?variant=default
 *
 * REST, not WebSocket: a layout is slow-changing configuration, fetched once when the page
 * opens. The prices inside the widgets still come over the WebSocket.
 */
@Controller('layout')
export class LayoutController {
  @Get()
  layout(@Query('variant') variant: unknown): LayoutDocument {
    const parsed = LayoutVariantSchema.safeParse(variant ?? 'default');
    if (!parsed.success) {
      throw new BadRequestException(`variant must be one of ${LAYOUT_VARIANTS.join(', ')}`);
    }
    return LAYOUTS[parsed.data];
  }
}
