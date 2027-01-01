import { supabase } from "@/lib/supabase";
import type {
  EmergencyContactDto,
  UpsertEmergencyContactInput,
} from "../types";

export const MAX_EMERGENCY_CONTACTS = 5;
export const CONTACT_NAME_MAX_LENGTH = 60;
export const CONTACT_PHONE_MAX_LENGTH = 20;
export const CONTACT_RELATIONSHIP_MAX_LENGTH = 30;

const PHONE_RE = /^[+]?[0-9 ()-]{6,20}$/;

let cachedContacts: EmergencyContactDto[] | null = null;

/** Returns the last fetched emergency contacts synchronously for instant UI layout. */
export function getCachedEmergencyContacts(): EmergencyContactDto[] {
  return cachedContacts ?? [];
}

/** Clears cached emergency contacts (e.g. on sign-out or account switch). */
export function clearEmergencyContactsCache(): void {
  cachedContacts = null;
}

export function validateContactName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Contact name is required.");
  }
  if (trimmed.length > CONTACT_NAME_MAX_LENGTH) {
    throw new Error(
      `Contact name cannot exceed ${CONTACT_NAME_MAX_LENGTH} characters.`
    );
  }
  return trimmed;
}

export function validateContactPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Phone number is required.");
  }
  const digitCount = trimmed.replace(/\D/g, "").length;
  if (!PHONE_RE.test(trimmed) || digitCount < 6 || digitCount > 15) {
    throw new Error("Enter a valid phone number.");
  }
  return trimmed;
}

export function validateContactRelationship(
  raw: string | null | undefined
): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > CONTACT_RELATIONSHIP_MAX_LENGTH) {
    throw new Error(
      `Relationship cannot exceed ${CONTACT_RELATIONSHIP_MAX_LENGTH} characters.`
    );
  }
  return trimmed;
}

function contactError(error: { code?: string; message?: string }): Error {
  const message = error.message?.trim() || "Emergency contact request failed.";
  switch (error.code) {
    case "42501":
      return new Error(message || "Please sign in again.");
    case "P0002":
      return new Error(message || "Emergency contact not found.");
    case "54000":
      return new Error(message || `You can save up to ${MAX_EMERGENCY_CONTACTS} emergency contacts.`);
    case "22023":
      return new Error(message || "Check the contact details and try again.");
    default:
      return new Error(message);
  }
}

function mapContact(row: any): EmergencyContactDto {
  return {
    id: row.id,
    name: row.name ?? "",
    phone: row.phone ?? "",
    relationship: row.relationship ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getEmergencyContacts(): Promise<EmergencyContactDto[]> {
  const { data, error } = await supabase.rpc("get_emergency_contacts");
  if (error) throw contactError(error);
  const list = (Array.isArray(data) ? data : []).map(mapContact);
  cachedContacts = list;
  return list;
}

export async function upsertEmergencyContact(
  input: UpsertEmergencyContactInput
): Promise<EmergencyContactDto> {
  const name = validateContactName(input.name);
  const phone = validateContactPhone(input.phone);
  const relationship = validateContactRelationship(input.relationship);

  const { data, error } = await supabase.rpc("upsert_emergency_contact", {
    p_name: name,
    p_phone: phone,
    p_id: input.id ?? null,
    p_relationship: relationship,
  });
  if (error) throw contactError(error);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    throw new Error("Could not save emergency contact.");
  }
  const saved = mapContact(row);
  if (cachedContacts) {
    const idx = cachedContacts.findIndex((c) => c.id === saved.id);
    cachedContacts =
      idx >= 0
        ? cachedContacts.map((c) => (c.id === saved.id ? saved : c))
        : [...cachedContacts, saved];
  } else {
    cachedContacts = [saved];
  }
  return saved;
}

export async function deleteEmergencyContact(id: string): Promise<boolean> {
  if (!id?.trim()) throw new Error("Emergency contact ID is required.");
  const { data, error } = await supabase.rpc("delete_emergency_contact", {
    p_id: id,
  });
  if (error) throw contactError(error);
  const deleted = Boolean(data);
  if (deleted && cachedContacts) {
    cachedContacts = cachedContacts.filter((c) => c.id !== id);
  }
  return deleted;
}
