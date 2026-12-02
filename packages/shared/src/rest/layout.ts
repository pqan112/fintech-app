import { z } from 'zod';
import { MarketSymbolSchema } from '../protocol/primitives.js';

/**
 * Lesson 08: server-driven UI. GET /api/layout?variant=default
 *
 * The server describes WHAT to show as a list of widgets: { id, component, props }.
 * The client owns HOW: a registry maps each component name to a React component it ships.
 * The server can only pick from that menu. It can never send HTML or code.
 */

export const LAYOUT_VARIANTS = ['default', 'compact', 'broken'] as const;
export const LayoutVariantSchema = z.enum(LAYOUT_VARIANTS);
export type LayoutVariant = z.infer<typeof LayoutVariantSchema>;

/** The only layout format this client understands. A version 2 layout is rejected as a whole. */
export const LAYOUT_VERSION = 1;

/** Safety limits: a layout is configuration, not data. Nothing legitimate needs more. */
const MAX_WIDGETS = 20;

const WidgetIdSchema = z.string().min(1).max(40);
const TitleSchema = z.string().min(1).max(40);

/** Which quote field a metric card shows. Values are already decimal strings: no maths here. */
export const MetricFieldSchema = z.enum(['price', 'bid', 'ask']);
export type MetricField = z.infer<typeof MetricFieldSchema>;

/**
 * Props are STRICT (unknown keys are rejected), unlike server events (z.object, unknown keys
 * stripped). A prop the client does not understand means it cannot draw what the server meant,
 * and a key like "html" or "onClick" is a red flag. A visible fallback beats a silently
 * different widget. Every number has bounds, so props cannot ask for 1e9 rows.
 */
const widget = <const C extends string, P extends z.ZodType>(component: C, props: P) =>
  z.object({ id: WidgetIdSchema, component: z.literal(component), props });

export const WidgetSchema = z.discriminatedUnion('component', [
  widget(
    'metric-card',
    z.strictObject({ title: TitleSchema, symbol: MarketSymbolSchema, field: MetricFieldSchema }),
  ),
  widget(
    'order-book',
    z.strictObject({ symbol: MarketSymbolSchema, depth: z.number().int().min(1).max(10) }),
  ),
  widget(
    'trade-table',
    z.strictObject({ symbol: MarketSymbolSchema, limit: z.number().int().min(1).max(20) }),
  ),
  widget('chart', z.strictObject({ symbol: MarketSymbolSchema })),
  /** Lesson 12: transaction history (all symbols), infinite scroll. Height in rows. */
  widget('transaction-history', z.strictObject({ visibleRows: z.number().int().min(5).max(30) })),
]);

export type Widget = z.infer<typeof WidgetSchema>;
export type WidgetComponent = Widget['component'];
export type WidgetOf<C extends WidgetComponent> = Extract<Widget, { component: C }>;
export type WidgetPropsOf<C extends WidgetComponent> = WidgetOf<C>['props'];

export const WIDGET_COMPONENTS: readonly WidgetComponent[] = WidgetSchema.options.map(
  (option) => option.shape.component.value,
);

/**
 * The envelope is validated as a whole, but widgets stay `unknown` here: each one is
 * validated on its own (parseLayout), so one bad widget cannot take the whole page down.
 */
export const LayoutDocumentSchema = z.object({
  version: z.literal(LAYOUT_VERSION),
  variant: LayoutVariantSchema,
  widgets: z.array(z.unknown()).max(MAX_WIDGETS),
});

/** What the api sends. widgets is unknown[] because the "broken" variant is broken on purpose. */
export type LayoutDocument = z.infer<typeof LayoutDocumentSchema>;

export type InvalidWidgetReason = 'NOT_AN_OBJECT' | 'UNKNOWN_COMPONENT' | 'INVALID_PROPS';

/** One slot of the page after validation: a widget to render, or a reason to show a fallback. */
export type LayoutSlot =
  | { kind: 'widget'; widget: Widget }
  | { kind: 'invalid'; id: string; component: string; reason: InvalidWidgetReason; detail: string };

export interface ParsedLayout {
  version: typeof LAYOUT_VERSION;
  variant: LayoutVariant;
  slots: LayoutSlot[];
}

export type ParseLayoutResult = { ok: true; layout: ParsedLayout } | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Validate one widget. Never throws: a bad widget becomes an "invalid" slot. */
export function parseWidget(raw: unknown, index: number): LayoutSlot {
  if (!isRecord(raw)) {
    return {
      kind: 'invalid',
      id: `#${index}`,
      component: '?',
      reason: 'NOT_AN_OBJECT',
      detail: `widget #${index} is ${raw === null ? 'null' : typeof raw}`,
    };
  }
  // Only for the fallback label. Never used to pick or render anything.
  const id = typeof raw.id === 'string' ? raw.id.slice(0, 40) : `#${index}`;
  const component = typeof raw.component === 'string' ? raw.component.slice(0, 40) : '?';

  if (!(WIDGET_COMPONENTS as readonly string[]).includes(component)) {
    return {
      kind: 'invalid',
      id,
      component,
      reason: 'UNKNOWN_COMPONENT',
      detail: `"${component}" is not in the registry`,
    };
  }
  const result = WidgetSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.') ?? '';
    return {
      kind: 'invalid',
      id,
      component,
      reason: 'INVALID_PROPS',
      detail: `${path || '(root)'}: ${issue?.message ?? 'invalid'}`,
    };
  }
  return { kind: 'widget', widget: result.data };
}

/**
 * Two levels of failure:
 * - the envelope is wrong (not an object, unknown version, too many widgets) → { ok: false },
 *   the client shows its built-in layout;
 * - one widget is wrong → that slot is "invalid", every other slot still renders.
 */
export function parseLayout(raw: unknown): ParseLayoutResult {
  const envelope = LayoutDocumentSchema.safeParse(raw);
  if (!envelope.success) {
    const issue = envelope.error.issues[0];
    return {
      ok: false,
      error: `layout rejected: ${issue?.path.join('.') || '(root)'}: ${issue?.message ?? 'invalid'}`,
    };
  }
  const { version, variant, widgets } = envelope.data;
  return { ok: true, layout: { version, variant, slots: widgets.map(parseWidget) } };
}
