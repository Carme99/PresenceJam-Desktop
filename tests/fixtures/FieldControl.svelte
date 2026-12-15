<script lang="ts">
  import { getFieldContext } from '#lib/ui/field-context';

  const field = getFieldContext();
</script>

<input
  id={field?.id}
  aria-describedby={field?.describedBy}
  aria-invalid={field?.invalid ? 'true' : undefined}
/>
