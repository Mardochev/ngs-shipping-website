export type PickupOffice = {
  title: string
  addressLines: string[]
  agentPhoneLabel: string
  agentPhone: string
}

const PORT_AU_PRINCE_OFFICE: PickupOffice = {
  title: "Biwo NGS — Port-au-Prince",
  addressLines: ["Delmas 33, Rue Lafontan #15", "Port-au-Prince, Haïti"],
  agentPhoneLabel: "Telefòn ajan",
  agentPhone: "+509 37 71 74 34",
}

function normalizeCity(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
}

// Only Port-au-Prince has a pickup office listed for now. Destinations are
// stored as "Port-au-Prince, Haiti" (shipments) or "Port-au-Prince" (letters).
export function getPickupOffice(destination: string | null | undefined): PickupOffice | null {
  if (!destination) return null
  return normalizeCity(destination).startsWith("portauprince") ? PORT_AU_PRINCE_OFFICE : null
}
