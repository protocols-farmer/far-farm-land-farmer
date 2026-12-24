// src/features/chat/chat.permissions.ts
//
// Who can do what in a room. The same rules as the website's chatPermissions.ts; the
// website only uses them to show or hide buttons, the server is what enforces them.
import { ROOM_PERMISSIONS } from "./chat.types.ts";
import type { ChatRole, RoomModAction, RoomPermission } from "./chat.types.ts";

export const roleFromPermissions = (permissions: readonly string[]): ChatRole => {
  let count = 0;
  for (const permission of ROOM_PERMISSIONS) {
    if (permissions.includes(permission)) {
      count = count + 1;
    }
  }
  if (count === ROOM_PERMISSIONS.length) {
    return "RED_MOD";
  }
  if (count > 0) {
    return "YELLOW_MOD";
  }
  return "USER";
};

/** The permissions in a fixed order, unknown values dropped. */
export const cleanPermissions = (permissions: readonly string[]): RoomPermission[] => {
  const cleaned: RoomPermission[] = [];
  for (const permission of ROOM_PERMISSIONS) {
    if (permissions.includes(permission)) {
      cleaned.push(permission);
    }
  }
  return cleaned;
};

export const isModeratorRole = (role: ChatRole): boolean => {
  return role === "RED_MOD" || role === "YELLOW_MOD";
};

export const canDo = (permissions: readonly string[], action: RoomModAction): boolean => {
  const role = roleFromPermissions(permissions);
  if (action === "DELETE_MESSAGE") {
    return isModeratorRole(role);
  }
  if (action === "TIMEOUT" || action === "UNTIMEOUT") {
    return permissions.includes("TIMEOUT");
  }
  if (action === "KICK") {
    return permissions.includes("KICK");
  }
  if (action === "BAN" || action === "UNBAN") {
    return permissions.includes("BAN");
  }
  // CHANGE_PERMISSIONS
  return role === "RED_MOD";
};

const RANK: Record<ChatRole, number> = {
  RED_MOD: 2,
  YELLOW_MOD: 1,
  USER: 0,
};

/**
 * Can this moderator act on this person? Never on yourself, never on the room's
 * creator, and only on people below you. The creator is the one red moderator who can
 * act on other red moderators.
 */
export const canActOn = (input: {
  actorId: string;
  actorRole: ChatRole;
  targetId: string;
  targetRole: ChatRole;
  ownerId: string | null;
}): boolean => {
  if (input.actorId === input.targetId) {
    return false;
  }
  if (input.ownerId !== null && input.targetId === input.ownerId) {
    return false;
  }
  if (input.ownerId !== null && input.actorId === input.ownerId) {
    return true;
  }
  return RANK[input.actorRole] > RANK[input.targetRole];
};
