// src/lib/features/chat/chatCommands.ts
//
// Every slash command, in one place: the input's autocomplete, the command checks
// (chatCommandValidation.ts) and the "Commands" dialog all read this list.

import type { RoomModAction } from "./chatPermissions";

export type ChatCommand = {
  cmd: string;
  usage: string;
  description: string;
  example: string;
  /** The room permission it needs (chatPermissions.ts); null means anyone can use it. */
  permission: RoomModAction | null;
  /** Takes a username as its first argument (the input then suggests members). */
  targetsUser: boolean;
  /** Only the room's owner can use it (room settings, not moderation). */
  ownerOnly?: boolean;
};

export const CHAT_COMMANDS: ChatCommand[] = [
  {
    cmd: "poll",
    usage: "/poll Question | Option 1 | Option 2 ...",
    description: "Start a poll. Separate the question and each option with |.",
    example: "/poll Tabs or spaces? | Tabs | Spaces",
    permission: null,
    targetsUser: false,
  },
  {
    cmd: "dice",
    usage: "/dice",
    description: "Roll a six-sided die.",
    example: "/dice",
    permission: null,
    targetsUser: false,
  },
  {
    cmd: "timeout",
    usage: '/timeout username [minutes] "reason"',
    description:
      "Stop someone from writing for a while (10 minutes if you give no number). The reason goes in double quotes.",
    example: '/timeout jonas 15 "please calm down"',
    permission: "TIMEOUT",
    targetsUser: true,
  },
  {
    cmd: "untimeout",
    usage: "/untimeout username",
    description: "End someone's timeout early, so they can write again.",
    example: "/untimeout jonas",
    permission: "UNTIMEOUT",
    targetsUser: true,
  },
  {
    cmd: "kick",
    usage: '/kick username "reason"',
    description:
      "Remove someone from the room. The reason goes in double quotes. Nothing to undo: they can join again whenever they like.",
    example: '/kick jonas "spamming links"',
    permission: "KICK",
    targetsUser: true,
  },
  {
    cmd: "ban",
    usage: '/ban username "reason"',
    description: "Remove someone and stop them from joining again. The reason goes in double quotes.",
    example: '/ban jonas "repeated harassment"',
    permission: "BAN",
    targetsUser: true,
  },
  {
    cmd: "unban",
    usage: "/unban username",
    description: "Lift a ban, so the person can join the room again.",
    example: "/unban jonas",
    permission: "UNBAN",
    targetsUser: true,
  },
  {
    cmd: "slowmode",
    usage: "/slowmode off | 5s | 10s | 30s | 1m | 5m",
    description:
      "Make members wait between messages. Moderators aren't limited. Also in About this room.",
    example: "/slowmode 30s",
    permission: null,
    targetsUser: false,
    ownerOnly: true,
  },
];

/** Can this person use the command? (Owner-only ones need the owner; the rest a permission.) */
export const mayUseCommand = (
  command: ChatCommand,
  can: (permission: RoomModAction) => boolean,
  isOwner: boolean,
) => (command.ownerOnly ? isOwner : command.permission === null || can(command.permission));

/** Commands that only some moderators can use. */
export const isModCommand = (command: ChatCommand) => command.permission !== null;
