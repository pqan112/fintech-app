import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LAYOUT_VARIANTS, parseLayout } from '@fintech/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { LayoutController } from './layout.controller.js';

describe('LayoutController (Lesson 08)', () => {
  let controller: LayoutController;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [LayoutController] }).compile();
    controller = moduleRef.get(LayoutController);
  });

  it('serves the default layout when no variant is given', () => {
    expect(controller.layout(undefined).variant).toBe('default');
  });

  it('rejects an unknown variant with 400', () => {
    expect(() => controller.layout('admin')).toThrow(BadRequestException);
    expect(() => controller.layout(['default', 'compact'])).toThrow(BadRequestException);
  });

  it('every layout passes the shared envelope check (same parser as the client)', () => {
    for (const variant of LAYOUT_VARIANTS) {
      expect(parseLayout(controller.layout(variant)).ok).toBe(true);
    }
  });

  it('default and compact contain only valid widgets', () => {
    for (const variant of ['default', 'compact'] as const) {
      const result = parseLayout(controller.layout(variant));
      if (!result.ok) throw new Error(result.error);
      expect(result.layout.slots.every((s) => s.kind === 'widget')).toBe(true);
    }
  });

  it('broken mixes valid widgets with every kind of invalid one', () => {
    const result = parseLayout(controller.layout('broken'));
    if (!result.ok) throw new Error(result.error);
    const kinds = result.layout.slots.map((s) => (s.kind === 'widget' ? 'ok' : s.reason));
    expect(kinds).toEqual([
      'ok',
      'UNKNOWN_COMPONENT',
      'INVALID_PROPS',
      'INVALID_PROPS',
      'INVALID_PROPS',
      'NOT_AN_OBJECT',
      'ok',
    ]);
  });
});
