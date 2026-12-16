"use server"

import { revalidatePath } from "next/cache"
import { getServiceClient } from "@/lib/supabase/admin"
import { getAdminSession } from "@/lib/session"
import {
  MANIFEST_DESTINATIONS,
  MANIFEST_STATUSES,
  MANIFEST_TO_PACKAGE_STATUS,
  type ManifestStatus,
} from "@/lib/types"

type ActionResult = { error?: string; success?: string; manifestId?: string }

async function requireAdmin() {
  const session = await getAdminSession()
  if (!session) throw new Error("Unauthorized")
  return session
}

function pad(num: number, len = 4) {
  return String(num).padStart(len, "0")
}

async function nextManifestCounter() {
  const supabase = getServiceClient()
  const { data, error } = await supabase.rpc("next_counter", { counter_name: "manifest" } as never)
  if (error) throw error
  return Number(data)
}

// Recompute a manifest's aggregate totals from its member packages.
async function recalcTotals(manifestId: string) {
  const supabase = getServiceClient()
  const { data: pkgs } = await supabase
    .from("packages")
    .select("weight_lb, declared_value, quantity")
    .eq("manifest_id", manifestId)

  const { data: letterLinks } = await supabase
    .from("manifest_shipper_letters")
    .select("shipper_letters ( number_of_packages, total_weight, declared_value )")
    .eq("manifest_id", manifestId)

  const packageRows = (pkgs ?? []) as { weight_lb: number; declared_value: number; quantity: number }[]
  const letterRows = (
    (letterLinks ?? []) as unknown as {
      shipper_letters: { number_of_packages: number; total_weight: number; declared_value: number } | null
    }[]
  )
    .map((l) => l.shipper_letters)
    .filter((l): l is NonNullable<typeof l> => Boolean(l))
    .map((l) => ({ weight_lb: l.total_weight, declared_value: l.declared_value, quantity: l.number_of_packages }))
  const rows = [...packageRows, ...letterRows]
  const totalPackages = rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0)
  const totalWeight = Math.round(rows.reduce((sum, r) => sum + (Number(r.weight_lb) || 0), 0) * 100) / 100
  const totalDeclaredValue =
    Math.round(rows.reduce((sum, r) => sum + (Number(r.declared_value) || 0), 0) * 100) / 100

  await supabase
    .from("manifests")
    .update({
      total_packages: totalPackages,
      total_weight: totalWeight,
      total_declared_value: totalDeclaredValue,
      updated_at: new Date().toISOString(),
    })
    .eq("id", manifestId)
}

function errorMessage(err: unknown) {
  if (err instanceof Error) return err.message
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message)
  return "Unknown error"
}

// Create a new manifest from a set of selected packages and Shipper Letters.
// The manifest destination is where the cargo lands; each item keeps its own
// final city, so one Port-au-Prince manifest can carry Cap-Haïtien and Les
// Cayes items too.
export async function createManifest(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  try {
    return await createManifestUnsafe(formData)
  } catch (err) {
    return { error: `The manifest could not be saved: ${errorMessage(err)}` }
  }
}

async function createManifestUnsafe(formData: FormData): Promise<ActionResult> {
  await requireAdmin()
  const supabase = getServiceClient()

  const destination = String(formData.get("destination") ?? "").trim()
  const shipmentDate = String(formData.get("shipment_date") ?? "").trim()
  const carrier = String(formData.get("carrier") ?? "").trim()
  const flightNumber = String(formData.get("flight_number") ?? "").trim()
  const packageIds = (formData.getAll("package_ids") as string[]).filter(Boolean)
  const letterIds = (formData.getAll("letter_ids") as string[]).filter(Boolean)
  const isDraft = formData.get("intent") === "draft"

  if (!MANIFEST_DESTINATIONS.includes(destination as (typeof MANIFEST_DESTINATIONS)[number])) {
    return { error: "Please choose a valid destination." }
  }
  if (packageIds.length === 0 && letterIds.length === 0) {
    return { error: "Select at least one package or Shipper Letter to add to the manifest." }
  }
  const headerError = validateHeader(shipmentDate, carrier, flightNumber, !isDraft)
  if (headerError) return { error: headerError }

  if (letterIds.length > 0) {
    const [{ data: letterRows, error: lettersError }, { data: existingLinks, error: linksError }] =
      await Promise.all([
        supabase.from("shipper_letters").select("id").in("id", letterIds),
        supabase.from("manifest_shipper_letters").select("shipper_letter_id").in("shipper_letter_id", letterIds),
      ])
    if (lettersError || linksError) throw lettersError ?? linksError
    if ((letterRows ?? []).length !== letterIds.length) {
      return { error: "One or more Shipper Letters no longer exist. Refresh and try again." }
    }
    if ((existingLinks ?? []).length > 0) {
      return { error: "One or more Shipper Letters are already on another manifest. Refresh and try again." }
    }
  }

  if (packageIds.length > 0) {
    const { data: pkgRows, error: pkgError } = await supabase
      .from("packages")
      .select("id, manifest_id")
      .in("id", packageIds)
    if (pkgError) throw pkgError
    const rows = (pkgRows ?? []) as { id: string; manifest_id: string | null }[]
    if (rows.length !== packageIds.length) {
      return { error: "One or more packages no longer exist. Refresh and try again." }
    }
    if (rows.some((p) => p.manifest_id)) {
      return { error: "One or more packages are already on another manifest. Refresh and try again." }
    }
  }

  // Optional per-package quantity / declared value overrides captured in the builder.
  for (const pid of packageIds) {
    const qtyRaw = formData.get(`qty_${pid}`)
    const valRaw = formData.get(`val_${pid}`)
    const update: Record<string, number> = {}
    if (qtyRaw !== null && String(qtyRaw).trim() !== "") {
      update.quantity = Math.max(1, Math.round(Number(qtyRaw) || 1))
    }
    if (valRaw !== null && String(valRaw).trim() !== "") {
      update.declared_value = Math.max(0, Math.round((Number(valRaw) || 0) * 100) / 100)
    }
    if (Object.keys(update).length > 0) {
      await supabase.from("packages").update(update).eq("id", pid)
    }
  }

  const year = new Date().getFullYear()
  const manifestNumber = `NGS-MAN-${year}-${pad(await nextManifestCounter())}`

  const { data: manifest, error } = await supabase
    .from("manifests")
    .insert({
      manifest_number: manifestNumber,
      destination,
      shipment_date: shipmentDate || null,
      carrier: carrier || null,
      flight_number: flightNumber || null,
      status: isDraft ? "Draft" : "Manifested",
    })
    .select("id")
    .single()
  if (error) return { error: `The manifest could not be saved: ${error.message}` }

  const manifestId = manifest.id as string

  // Undo a partially saved manifest so a failure never leaves items half attached.
  async function rollback(message: string): Promise<ActionResult> {
    await supabase.from("manifest_shipper_letters").delete().eq("manifest_id", manifestId)
    await supabase
      .from("packages")
      .update({ manifest_id: null, status: "Ready for Shipment" })
      .eq("manifest_id", manifestId)
    await supabase.from("manifests").delete().eq("id", manifestId)
    return { error: `The manifest could not be saved: ${message}` }
  }

  if (packageIds.length > 0) {
    // Attach packages (reserving them for this manifest). A draft keeps them at
    // Ready for Shipment until it is confirmed. The manifest_id guard stops a
    // package from being taken by two manifests at once.
    const packageStatus = MANIFEST_TO_PACKAGE_STATUS[isDraft ? "Draft" : "Manifested"]
    const { data: attached, error: attachError } = await supabase
      .from("packages")
      .update({ manifest_id: manifestId, status: packageStatus, updated_at: new Date().toISOString() })
      .in("id", packageIds)
      .is("manifest_id", null)
      .select("id")
    if (attachError) return rollback(attachError.message)
    if ((attached ?? []).length !== packageIds.length) {
      return rollback("one or more packages were added to another manifest. Refresh and try again.")
    }

    // Write a tracking event per package so public tracking reflects the change.
    if (!isDraft) {
      await supabase.from("tracking_events").insert(
        packageIds.map((pid) => ({
          package_id: pid,
          status: "Manifested",
          location: "Pompano Beach, Florida, USA",
          note: `Added to manifest ${manifestNumber}`,
        })),
      )
    }
  }

  // Shipper Letters are linked, not copied, so the letter record is unchanged.
  if (letterIds.length > 0) {
    const { error: linkError } = await supabase
      .from("manifest_shipper_letters")
      .insert(letterIds.map((lid) => ({ manifest_id: manifestId, shipper_letter_id: lid })))
    if (linkError) return rollback(linkError.message)
  }

  await recalcTotals(manifestId)

  revalidatePath("/admin")
  revalidatePath(`/admin/manifests/${manifestId}`)
  return {
    success: isDraft ? `Draft manifest ${manifestNumber} saved.` : `Manifest ${manifestNumber} created.`,
    manifestId,
  }
}

const MAX_CARRIER_LENGTH = 100
const MAX_FLIGHT_LENGTH = 50

// Validate the editable header fields. Date and carrier are only required once
// a manifest leaves Draft; a draft shows them as "Pou konfime".
function validateHeader(shipmentDate: string, carrier: string, flightNumber: string, requireConfirmed: boolean) {
  if (shipmentDate && (!/^\d{4}-\d{2}-\d{2}$/.test(shipmentDate) || Number.isNaN(Date.parse(shipmentDate)))) {
    return "Please enter a valid shipment date."
  }
  if (carrier.length > MAX_CARRIER_LENGTH) return `Cargo carrier must be ${MAX_CARRIER_LENGTH} characters or fewer.`
  if (flightNumber.length > MAX_FLIGHT_LENGTH) {
    return `Flight / reference number must be ${MAX_FLIGHT_LENGTH} characters or fewer.`
  }
  if (requireConfirmed && (!shipmentDate || !carrier)) {
    return "Fill in the shipment date and cargo carrier, or use Save as Draft / Sove kòm bouyon to fill them in later."
  }
  return null
}

// Update manifest header fields.
export async function updateManifest(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin()
  const supabase = getServiceClient()

  const id = String(formData.get("id") ?? "")
  if (!id) return { error: "Missing manifest id." }
  const destination = String(formData.get("destination") ?? "").trim()
  const shipmentDate = String(formData.get("shipment_date") ?? "").trim()
  const carrier = String(formData.get("carrier") ?? "").trim()
  const flightNumber = String(formData.get("flight_number") ?? "").trim()

  if (!MANIFEST_DESTINATIONS.includes(destination as (typeof MANIFEST_DESTINATIONS)[number])) {
    return { error: "Please choose a valid destination." }
  }

  const { data: current, error: fetchError } = await supabase
    .from("manifests")
    .select("status")
    .eq("id", id)
    .maybeSingle()
  if (fetchError) return { error: `The manifest could not be saved: ${fetchError.message}` }
  if (!current) return { error: "This manifest no longer exists." }

  // Only the header changes here; the manifest number, its packages and
  // Shipper Letters, and each item's final city stay as they are.
  const headerError = validateHeader(shipmentDate, carrier, flightNumber, current.status !== "Draft")
  if (headerError) return { error: headerError }

  const { error } = await supabase
    .from("manifests")
    .update({
      destination,
      shipment_date: shipmentDate || null,
      carrier: carrier || null,
      flight_number: flightNumber || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
  if (error) return { error: `The manifest could not be saved: ${error.message}` }

  revalidatePath(`/admin/manifests/${id}`)
  revalidatePath("/admin")
  return { success: "Manifest updated." }
}

// Change a manifest's status and cascade the member packages' statuses.
export async function updateManifestStatus(formData: FormData): Promise<void> {
  await requireAdmin()
  const supabase = getServiceClient()
  const id = String(formData.get("id") ?? "")
  const status = String(formData.get("status") ?? "") as ManifestStatus
  if (!id || !MANIFEST_STATUSES.includes(status)) return

  const { data: manifest } = await supabase
    .from("manifests")
    .select("manifest_number, shipment_date, carrier")
    .eq("id", id)
    .maybeSingle()
  if (!manifest) return
  // A draft can't leave Draft until its date and carrier are confirmed.
  if (status !== "Draft" && (!manifest.shipment_date || !manifest.carrier)) return
  const manifestNumber = (manifest.manifest_number as string) ?? ""

  await supabase
    .from("manifests")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)

  // Cascade to the member packages.
  const packageStatus = MANIFEST_TO_PACKAGE_STATUS[status]
  const { data: pkgs } = await supabase.from("packages").select("id").eq("manifest_id", id)
  const ids = (pkgs ?? []).map((p) => (p as { id: string }).id)

  if (ids.length > 0) {
    await supabase
      .from("packages")
      .update({ status: packageStatus, updated_at: new Date().toISOString() })
      .eq("manifest_id", id)
    await supabase.from("tracking_events").insert(
      ids.map((pid) => ({
        package_id: pid,
        status: packageStatus,
        location:
          status === "Departed USA" || status === "Manifested" || status === "Draft"
            ? "Pompano Beach, Florida, USA"
            : status === "Arrived Haiti" || status === "Closed"
              ? "Haiti"
              : null,
        note: `Manifest ${manifestNumber} marked ${status}`,
      })),
    )
  }

  revalidatePath(`/admin/manifests/${id}`)
  revalidatePath("/admin")
}

// Remove a single package from a saved manifest (confirmed on the client).
export async function removePackageFromManifest(formData: FormData): Promise<void> {
  await requireAdmin()
  const supabase = getServiceClient()
  const manifestId = String(formData.get("manifest_id") ?? "")
  const packageId = String(formData.get("package_id") ?? "")
  if (!manifestId || !packageId) return

  await supabase
    .from("packages")
    .update({
      manifest_id: null,
      status: "Ready for Shipment",
      updated_at: new Date().toISOString(),
    })
    .eq("id", packageId)
    .eq("manifest_id", manifestId)

  await supabase.from("tracking_events").insert({
    package_id: packageId,
    status: "Ready for Shipment",
    location: "Pompano Beach, Florida, USA",
    note: "Removed from manifest",
  })

  await recalcTotals(manifestId)
  revalidatePath(`/admin/manifests/${manifestId}`)
  revalidatePath("/admin")
}

// Unlink a Shipper Letter from a manifest. The letter itself is not modified.
export async function removeShipperLetterFromManifest(formData: FormData): Promise<void> {
  await requireAdmin()
  const supabase = getServiceClient()
  const manifestId = String(formData.get("manifest_id") ?? "")
  const letterId = String(formData.get("letter_id") ?? "")
  if (!manifestId || !letterId) return

  await supabase
    .from("manifest_shipper_letters")
    .delete()
    .eq("manifest_id", manifestId)
    .eq("shipper_letter_id", letterId)

  await recalcTotals(manifestId)
  revalidatePath(`/admin/manifests/${manifestId}`)
  revalidatePath("/admin")
}

// Add more eligible packages to an existing manifest (Edit Manifest flow).
export async function addPackagesToManifest(formData: FormData): Promise<void> {
  await requireAdmin()
  const supabase = getServiceClient()
  const manifestId = String(formData.get("manifest_id") ?? "")
  const packageIds = (formData.getAll("package_ids") as string[]).filter(Boolean)
  if (!manifestId || packageIds.length === 0) return

  const { data: manifest } = await supabase
    .from("manifests")
    .select("manifest_number, status")
    .eq("id", manifestId)
    .maybeSingle()
  if (!manifest) return
  const manifestNumber = (manifest.manifest_number as string) ?? ""
  const manifestStatus = (manifest.status as ManifestStatus) ?? "Manifested"
  const packageStatus = MANIFEST_TO_PACKAGE_STATUS[manifestStatus]

  // Packages keep their own final city, so any unassigned package can join.
  const { data: attached } = await supabase
    .from("packages")
    .update({ manifest_id: manifestId, status: packageStatus, updated_at: new Date().toISOString() })
    .in("id", packageIds)
    .is("manifest_id", null)
    .select("id")
  const eligibleIds = (attached ?? []).map((p) => (p as { id: string }).id)
  if (eligibleIds.length === 0) return

  await supabase.from("tracking_events").insert(
    eligibleIds.map((pid) => ({
      package_id: pid,
      status: packageStatus,
      location: "Pompano Beach, Florida, USA",
      note: `Added to manifest ${manifestNumber}`,
    })),
  )

  await recalcTotals(manifestId)
  revalidatePath(`/admin/manifests/${manifestId}`)
  revalidatePath("/admin")
}
