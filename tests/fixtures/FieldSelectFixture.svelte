<script lang="ts">
  import Field from '#lib/ui/Field.svelte';
  import Select from '#lib/ui/Select.svelte';
</script>

<Field label="Presence" id="ctx-presence" hint="Applies while the rule is active" error="Pick one">
  <Select
    id="ctx-presence"
    options={[
      { value: 'none', label: 'None' },
      { value: 'away', label: 'Away' }
    ]}
    value="none"
  />
</Field>
