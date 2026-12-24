//src/components/pages/chat/CommandHelpDialog.tsx
"use client";

import React from "react";
import { useChatStore } from "@/lib/stores/chatStore";
import { CHAT_COMMANDS, isModCommand, type ChatCommand } from "@/lib/features/chat/chatCommands";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

function CommandRow({ command }: { command: ChatCommand }) {
  return (
    <li className="space-y-1.5 py-4 first:pt-0 last:pb-0">
      <code className="font-mono text-sm font-bold text-primary">{command.usage}</code>
      <p className="text-sm text-muted-foreground leading-relaxed">{command.description}</p>
      <p className="text-xs text-muted-foreground">
        Example: <code className="font-mono text-foreground">{command.example}</code>
      </p>
    </li>
  );
}

/** Every slash command, opened from the room header or the hint under the input. */
export default function CommandHelpDialog({ isModerator }: { isModerator: boolean }) {
  const isOpen = useChatStore((state) => state.isCommandHelpOpen);
  const setCommandHelpOpen = useChatStore((state) => state.setCommandHelpOpen);

  const everyone = CHAT_COMMANDS.filter((c) => !isModCommand(c) && !c.ownerOnly);
  const ownerCommands = CHAT_COMMANDS.filter((c) => c.ownerOnly);
  const moderators = CHAT_COMMANDS.filter(isModCommand);

  return (
    <Dialog open={isOpen} onOpenChange={setCommandHelpOpen}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Chat commands</DialogTitle>
          <DialogDescription>
            Type a command at the start of a message. Typing / shows suggestions, and @ mentions
            someone. If a command is written wrong, the problem is shown under the message box.
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-3">
          <h3 className="text-xs font-bold text-muted-foreground">Everyone</h3>
          <ul className="divide-y">
            {everyone.map((command) => (
              <CommandRow key={command.cmd} command={command} />
            ))}
          </ul>
        </section>

        <section className="space-y-3 border-t pt-5">
          <div className="space-y-1">
            <h3 className="text-xs font-bold text-muted-foreground">Room moderators</h3>
            {!isModerator && (
              <p className="text-xs text-muted-foreground">
                Each moderator can use only the ones a red moderator gave them.
              </p>
            )}
          </div>
          <ul className="divide-y">
            {moderators.map((command) => (
              <CommandRow key={command.cmd} command={command} />
            ))}
          </ul>
        </section>

        <section className="space-y-3 border-t pt-5">
          <h3 className="text-xs font-bold text-muted-foreground">Room owner</h3>
          <ul className="divide-y">
            {ownerCommands.map((command) => (
              <CommandRow key={command.cmd} command={command} />
            ))}
          </ul>
        </section>
      </DialogContent>
    </Dialog>
  );
}
