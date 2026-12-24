// src/lib/features/chat/chatPermissions.ts
//
// Who can do what in a room. Room roles are separate from site roles.
//
// A red moderator gives each moderator the permissions they want them to have, out of
// three: Time out, Kick and Ban. The role follows from them:
// - all three: red moderator. Red moderators run the room (the creator is one) and are
//   the only ones who can give and take permissions;
// - one or two: yellow moderator;
// - none: member.
// Every moderator (red or yellow) can also delete other people's messages.
// The commands, the member menu and the message menu read this; the server enforces
// the same rules.
import { ChatRole } from "./chatTypes";

/** What a red moderator can give a member. Each one comes with its undo. */
export const ROOM_PERMISSIONS = ["TIMEOUT", "KICK", "BAN"] as const;
export type RoomPermission = (typeof ROOM_PERMISSIONS)[number];

export const PERMISSION_TEXT: Record<RoomPermission, { label: string; hint: string }> = {
  TIMEOUT: { label: "Time out", hint: "Time members out and remove timeouts" },
  KICK: { label: "Kick", hint: "Remove members (they can join again)" },
  BAN: { label: "Ban", hint: "Ban members and remove bans" },
};

/** Every action a member might try, and what it needs. */
export type RoomModAction =
  | "DELETE_MESSAGE"
  | "TIMEOUT"
  | "UNTIMEOUT"
  | "KICK"
  | "BAN"
  | "UNBAN"
  | "CHANGE_PERMISSIONS";

export const ROLE_LABELS: Record<ChatRole, string> = {
  [ChatRole.RED_MOD]: "Red moderator",
  [ChatRole.YELLOW_MOD]: "Yellow moderator",
  [ChatRole.USER]: "Member",
};

export const roleFromPermissions = (permissions: readonly RoomPermission[]): ChatRole => {
  const count = ROOM_PERMISSIONS.filter((p) => permissions.includes(p)).length;
  if (count === ROOM_PERMISSIONS.length) return ChatRole.RED_MOD;
  if (count > 0) return ChatRole.YELLOW_MOD;
  return ChatRole.USER;
};

/** Someone's standing in a room, as the roster or the member row has it. */
export type RoomStanding = {
  role: ChatRole;
  permissions?: readonly RoomPermission[] | null;
};

export const isRoomModerator = (standing: RoomStanding | null | undefined) =>
  standing?.role === ChatRole.RED_MOD || standing?.role === ChatRole.YELLOW_MOD;

export const canDo = (standing: RoomStanding | null | undefined, action: RoomModAction) => {
  if (!standing) return false;
  const permissions = standing.permissions ?? [];
  switch (action) {
    case "DELETE_MESSAGE":
      return isRoomModerator(standing);
    case "TIMEOUT":
    case "UNTIMEOUT":
      return permissions.includes("TIMEOUT");
    case "KICK":
      return permissions.includes("KICK");
    case "BAN":
    case "UNBAN":
      return permissions.includes("BAN");
    case "CHANGE_PERMISSIONS":
      return standing.role === ChatRole.RED_MOD;
  }
};

const RANK: Record<ChatRole, number> = {
  [ChatRole.RED_MOD]: 2,
  [ChatRole.YELLOW_MOD]: 1,
  [ChatRole.USER]: 0,
};

/**
 * Can this moderator act on this person? Never on yourself, never on the room's
 * creator, and only on people below you. The creator is the one red moderator who
 * can act on other red moderators.
 */
export const canActOn = ({
  actorId,
  actorRole,
  targetId,
  targetRole,
  ownerId,
}: {
  actorId: string | null | undefined;
  actorRole: ChatRole | null | undefined;
  targetId: string;
  targetRole: ChatRole | null | undefined;
  ownerId: string | null | undefined;
}) => {
  if (!actorId || !actorRole || actorId === targetId) return false;
  if (targetId === ownerId) return false;
  if (actorId === ownerId) return true;
  return RANK[actorRole] > RANK[targetRole ?? ChatRole.USER];
};
