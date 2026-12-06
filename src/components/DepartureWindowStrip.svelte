<script lang="ts">
  import type { DepartureWindowSlot } from '../lib/departureWindow';

  export let slots: DepartureWindowSlot[];
  export let onSelect: (slot: DepartureWindowSlot) => void;

  function describe(slot: DepartureWindowSlot): string {
    const advisory = slot.modelAdvisories.length ? ` · Model advisory: ${slot.modelAdvisories.join('; ')}` : '';
    return `${slot.labelZ} (${slot.sourceKind}): ${slot.band} — ${slot.limiter}${advisory}`;
  }

  function ariaLabel(slot: DepartureWindowSlot): string {
    const advisory = slot.modelAdvisories.length ? `, model advisory ${slot.modelAdvisories.join('; ')}` : '';
    return `${slot.labelZ}: ${slot.band}, ${slot.limiter}${advisory}`;
  }
</script>

<div class="fs-window-strip">
  {#each slots as slot (slot.epochMs)}
    <button
      type="button"
      class="fs-slot"
      data-band={slot.band}
      title={describe(slot)}
      aria-label={ariaLabel(slot)}
      on:click={() => onSelect(slot)}
    >
      <span class="fs-mono fs-slot-hr">{slot.labelZ}</span>
      <span class="fs-slot-dot" data-band={slot.band}></span>
      {#if slot.modelAdvisories.length}
        <span class="fs-slot-advisory" aria-hidden="true">!</span>
      {/if}
    </button>
  {/each}
</div>

<style>
  .fs-mono {
    font-variant-numeric: tabular-nums;
  }
  .fs-window-strip {
    display: flex;
    gap: 5px;
    overflow-x: auto;
    padding-bottom: 2px;
  }
  .fs-slot {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 6px 8px;
    border-radius: 10px;
    border: 1px solid var(--fs-border);
    background: var(--fs-sunk);
    color: var(--fs-ink);
    cursor: pointer;
  }
  .fs-slot-hr {
    font-size: 10px;
    font-weight: 600;
  }
  .fs-slot-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--fs-ink3);
  }
  .fs-slot-dot[data-band='Low Risk'] {
    background: var(--fs-low);
  }
  .fs-slot-dot[data-band='Moderate Risk'] {
    background: var(--fs-mod);
  }
  .fs-slot-dot[data-band='High Risk'] {
    background: var(--fs-high);
  }
  .fs-slot-advisory {
    font-size: 10px;
    font-weight: 700;
    color: var(--fs-mod);
    line-height: 1;
  }
</style>
