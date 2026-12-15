import { getContext } from 'svelte';

/**
 * Reactive context exposed by `Field` so a caller's control component can wire
 * the label id, hint/error description ids and invalid state without Field
 * knowing the control's markup.
 *
 * ```svelte
 * <!-- inside a child component rendered in Field's children snippet -->
 * <script lang="ts">
 *   import { getFieldContext } from '#lib/ui/field-context';
 *   const field = getFieldContext();
 * </script>
 * <input id={field?.id} aria-describedby={field?.describedBy}
 *        aria-invalid={field?.invalid ? 'true' : undefined} />
 * ```
 */
export interface FieldContext {
  /** The id the Field label's `for` attribute targets. */
  readonly id: string;
  /** Space-separated id list for hint and error text, if any. */
  readonly describedBy: string | undefined;
  /** `true` when the field currently carries an error message. */
  readonly invalid: boolean;
  /** The current error message, when present. */
  readonly error: string | undefined;
}

export const FIELD_CONTEXT = Symbol('presencejam-field');

export function getFieldContext(): FieldContext | undefined {
  return getContext<FieldContext | undefined>(FIELD_CONTEXT);
}
