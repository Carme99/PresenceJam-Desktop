<script lang="ts">
  import Field from '#lib/ui/Field.svelte';
  import FieldControl from './FieldControl.svelte';
</script>

<Field label="Poll interval" id="ctx-poll" hint="Seconds between checks" error="Must be 10 to 60">
  <FieldControl />
</Field>
