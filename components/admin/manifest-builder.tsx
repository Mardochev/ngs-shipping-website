"use client"

import { useActionState, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { createManifest } from "@/lib/actions/manifests"
import {
  MANIFEST_DESTINATIONS,
  finalCityLabel,
  letterMatchesDestination,
  type ManifestLetter,
  type ShipmentWithCustomer,
} from "@/lib/types"
import { SubmitButton } from "./submit-button"

const inputClass =
  "w-full rounded-lg border border-input bg-navy-deep px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
const labelClass = "text-xs font-medium uppercase tracking-wide text-muted-foreground"

const ALL_CITIES = "all"

export function ManifestBuilder({
  eligiblePackages,
  eligibleLetters,
  onDone,
}: {
  eligiblePackages: ShipmentWithCustomer[]
  eligibleLetters: ManifestLetter[]
  onDone: () => void
}) {
  const router = useRouter()
  const [state, formAction] = useActionState(createManifest, {})
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [selectedLetters, setSelectedLetters] = useState<Set<string>>(new Set())
  const [qty, setQty] = useState<Record<string, number>>({})
  const [val, setVal] = useState<Record<string, number>>({})
  const [destination, setDestination] = useState("")
  const [cityFilter, setCityFilter] = useState<string>(ALL_CITIES)

  // The filter only changes what is listed; selections are kept across
  // filter changes so one manifest can carry packages for several final cities.
  const visiblePackages = useMemo(
    () =>
      cityFilter === ALL_CITIES ? eligiblePackages : eligiblePackages.filter((p) => p.destination === cityFilter),
    [cityFilter, eligiblePackages],
  )
  const visibleLetters = useMemo(
    () =>
      cityFilter === ALL_CITIES
        ? eligibleLetters
        : eligibleLetters.filter((l) => letterMatchesDestination(l.destination_city, cityFilter)),
    [cityFilter, eligibleLetters],
  )
  const visibleCount = visiblePackages.length + visibleLetters.length
  const selectedCount = selected.size + selectedLetters.size
  const visibleSelectedCount =
    visiblePackages.filter((p) => selected.has(p.id)).length +
    visibleLetters.filter((l) => selectedLetters.has(l.id)).length
  const allVisibleSelected = visibleCount > 0 && visibleSelectedCount === visibleCount

  useEffect(() => {
    if (state?.manifestId) {
      router.push(`/admin/manifests/${state.manifestId}`)
      router.refresh()
      onDone()
    }
  }, [state, onDone, router])

  function toggleIn(setter: typeof setSelected, id: string) {
    setter((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAllVisible() {
    const packageIds = visiblePackages.map((p) => p.id)
    const letterIds = visibleLetters.map((l) => l.id)
    const apply = (prev: Set<string>, ids: string[]) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (allVisibleSelected) next.delete(id)
        else next.add(id)
      }
      return next
    }
    setSelected((prev) => apply(prev, packageIds))
    setSelectedLetters((prev) => apply(prev, letterIds))
  }

  const selectedPackages = useMemo(
    () => eligiblePackages.filter((p) => selected.has(p.id)),
    [eligiblePackages, selected],
  )
  const selectedLetterRows = useMemo(
    () => eligibleLetters.filter((l) => selectedLetters.has(l.id)),
    [eligibleLetters, selectedLetters],
  )

  const totals = useMemo(() => {
    let totalPackages = 0
    let totalWeight = 0
    let totalDeclaredValue = 0
    for (const p of selectedPackages) {
      totalPackages += qty[p.id] ?? p.quantity ?? 1
      totalWeight += Number(p.weight_lb) || 0
      totalDeclaredValue += val[p.id] ?? (Number(p.declared_value) || 0)
    }
    for (const l of selectedLetterRows) {
      totalPackages += Number(l.number_of_packages) || 0
      totalWeight += Number(l.total_weight) || 0
      totalDeclaredValue += Number(l.declared_value) || 0
    }
    return {
      totalPackages,
      totalWeight: Math.round(totalWeight * 100) / 100,
      totalDeclaredValue: Math.round(totalDeclaredValue * 100) / 100,
    }
  }, [selectedPackages, selectedLetterRows, qty, val])

  const cityBreakdown = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of selectedPackages) {
      const c = finalCityLabel(p.destination)
      counts.set(c, (counts.get(c) ?? 0) + 1)
    }
    for (const l of selectedLetterRows) {
      const c = finalCityLabel(l.destination_city)
      counts.set(c, (counts.get(c) ?? 0) + 1)
    }
    return [...counts.entries()]
  }, [selectedPackages, selectedLetterRows])

  return (
    <form action={formAction} className="flex flex-col gap-5">
      {state?.error && (
        <p
          className="rounded-lg border border-apricot-light/40 bg-apricot-light/10 px-3 py-2 text-sm text-apricot-light"
          role="alert"
        >
          {state.error}
        </p>
      )}

      {/* Selected items are submitted from state, so items hidden by the filter are still saved. */}
      {selectedPackages.map((p) => (
        <span key={p.id} hidden>
          <input type="hidden" name="package_ids" value={p.id} />
          <input type="hidden" name={`qty_${p.id}`} value={qty[p.id] ?? p.quantity ?? 1} />
          <input type="hidden" name={`val_${p.id}`} value={val[p.id] ?? (Number(p.declared_value) || 0)} />
        </span>
      ))}
      {selectedLetterRows.map((l) => (
        <input key={l.id} type="hidden" name="letter_ids" value={l.id} />
      ))}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label className={labelClass} htmlFor="destination">
            Shipment arrival destination
          </label>
          <select
            id="destination"
            name="destination"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            required
            className={inputClass}
          >
            <option value="" disabled>
              — Choose where the cargo lands —
            </option>
            {MANIFEST_DESTINATIONS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className={labelClass} htmlFor="shipment_date">
            Shipment date
          </label>
          <input id="shipment_date" name="shipment_date" type="date" className={inputClass} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className={labelClass} htmlFor="carrier">
            Cargo carrier / airline
          </label>
          <input id="carrier" name="carrier" placeholder="e.g. Sunrise Airways" className={inputClass} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className={labelClass} htmlFor="flight_number">
            Flight / reference number
          </label>
          <input id="flight_number" name="flight_number" placeholder="Optional" className={inputClass} />
        </div>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <label className={labelClass} htmlFor="city_filter">
              Filter by final city
            </label>
            <select
              id="city_filter"
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className={`${inputClass} sm:w-64`}
            >
              <option value={ALL_CITIES}>Tout destinasyon</option>
              {MANIFEST_DESTINATIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-4">
            <p className={labelClass} aria-live="polite">
              {selectedCount} selected · {visibleCount} shown
            </p>
            {visibleCount > 0 && (
              <button
                type="button"
                onClick={toggleAllVisible}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {allVisibleSelected ? "Clear shown" : "Select shown"}
              </button>
            )}
          </div>
        </div>

        <div className="max-h-80 overflow-auto rounded-xl border border-border">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-secondary/80 text-xs uppercase tracking-wide text-muted-foreground backdrop-blur">
              <tr>
                <th className="px-3 py-2.5 font-semibold">
                  <span className="sr-only">Select</span>
                </th>
                <th className="px-3 py-2.5 font-semibold">Tracking #</th>
                <th className="px-3 py-2.5 font-semibold">Sender</th>
                <th className="px-3 py-2.5 font-semibold">Receiver</th>
                <th className="px-3 py-2.5 font-semibold">Final city</th>
                <th className="px-3 py-2.5 font-semibold">Qty</th>
                <th className="px-3 py-2.5 font-semibold">Weight</th>
                <th className="px-3 py-2.5 font-semibold">Declared $</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visibleCount === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                    {cityFilter === ALL_CITIES
                      ? "No packages ready for shipment."
                      : `No packages ready for ${cityFilter}.`}
                  </td>
                </tr>
              )}
              {visiblePackages.map((p) => {
                const checked = selected.has(p.id)
                return (
                  <tr key={p.id} className={checked ? "bg-primary/5" : "transition-colors hover:bg-secondary/30"}>
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleIn(setSelected, p.id)}
                        className="h-4 w-4 accent-primary"
                        aria-label={`Select ${p.tracking_number}`}
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs font-semibold text-foreground">
                      {p.tracking_number}
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{p.customers?.full_name ?? "—"}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      <div>{p.recipient_name ?? "—"}</div>
                      <div className="text-xs">{p.recipient_phone ?? ""}</div>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-foreground">{finalCityLabel(p.destination)}</td>
                    <td className="px-3 py-2.5">
                      <input
                        type="number"
                        min="1"
                        aria-label={`Quantity for ${p.tracking_number}`}
                        value={qty[p.id] ?? p.quantity ?? 1}
                        onChange={(e) =>
                          setQty((prev) => ({ ...prev, [p.id]: Math.max(1, Number(e.target.value) || 1) }))
                        }
                        disabled={!checked}
                        className="w-16 rounded-md border border-input bg-navy-deep px-2 py-1 text-xs text-foreground focus:border-primary focus:outline-none disabled:opacity-50"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{p.weight_lb} lb</td>
                    <td className="px-3 py-2.5">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        aria-label={`Declared value for ${p.tracking_number}`}
                        value={val[p.id] ?? (Number(p.declared_value) || 0)}
                        onChange={(e) =>
                          setVal((prev) => ({ ...prev, [p.id]: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        disabled={!checked}
                        className="w-20 rounded-md border border-input bg-navy-deep px-2 py-1 text-xs text-foreground focus:border-primary focus:outline-none disabled:opacity-50"
                      />
                    </td>
                  </tr>
                )
              })}
              {visibleLetters.map((l) => {
                const checked = selectedLetters.has(l.id)
                return (
                  <tr key={l.id} className={checked ? "bg-primary/5" : "transition-colors hover:bg-secondary/30"}>
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleIn(setSelectedLetters, l.id)}
                        className="h-4 w-4 accent-primary"
                        aria-label={`Select ${l.reference_number}`}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-mono text-xs font-semibold text-foreground">{l.reference_number}</div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                        Shipper Letter
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{l.shipper_full_name}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      <div>{l.recipient_full_name}</div>
                      <div className="text-xs">{l.recipient_phone}</div>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-foreground">
                      {finalCityLabel(l.destination_city)}
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{l.number_of_packages}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{l.total_weight} lb</td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      ${(Number(l.declared_value) || 0).toFixed(2)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {cityBreakdown.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            Selected by final city: {cityBreakdown.map(([c, n]) => `${c} (${n})`).join(" · ")}
          </p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-navy-deep p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Total packages</p>
          <p className="mt-1 font-display text-2xl font-extrabold text-foreground">{totals.totalPackages}</p>
        </div>
        <div className="rounded-xl border border-border bg-navy-deep p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Total weight</p>
          <p className="mt-1 font-display text-2xl font-extrabold text-foreground">
            {totals.totalWeight} <span className="text-base font-semibold">lb</span>
          </p>
        </div>
        <div className="rounded-xl border border-border bg-navy-deep p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Total declared value</p>
          <p className="mt-1 font-display text-2xl font-extrabold text-foreground">
            ${totals.totalDeclaredValue.toFixed(2)}
          </p>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Generate Manifest needs a shipment date and a cargo carrier. If you don&apos;t have them yet, use Save as
        Draft / Sove kòm bouyon. They&apos;ll show as &quot;Pou konfime&quot; until you add them with Edit / Modifye.
      </p>

      <div className="flex flex-wrap justify-end gap-3 pt-1">
        <button
          type="button"
          onClick={onDone}
          className="rounded-lg border border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:bg-secondary"
        >
          Cancel
        </button>
        <SubmitButton name="intent" value="draft" variant="secondary" pendingText="Saving draft...">
          Save as Draft / Sove kòm bouyon
        </SubmitButton>
        <SubmitButton name="intent" value="generate" pendingText="Generating...">
          Generate Manifest
        </SubmitButton>
      </div>
    </form>
  )
}
