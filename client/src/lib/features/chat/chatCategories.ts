// src/lib/features/chat/chatCategories.ts
//
// The fixed list of room categories. Members pick one when they create a room; the
// lobby filters by it. Only we change this list (the API will check the same values).

export const CHAT_ROOM_CATEGORIES = [
  "general",
  "help",
  "web",
  "mobile",
  "backend",
  "ai_data",
  "games",
  "design",
  "open_source",
  "careers",
  "show_and_tell",
  "off_topic",
] as const;

export type ChatRoomCategory = (typeof CHAT_ROOM_CATEGORIES)[number];

export const CHAT_ROOM_CATEGORY_LABELS: Record<ChatRoomCategory, string> = {
  general: "General",
  help: "Help and questions",
  web: "Web development",
  mobile: "Mobile",
  backend: "Backend and DevOps",
  ai_data: "AI and data",
  games: "Game development",
  design: "Design and UX",
  open_source: "Open source",
  careers: "Careers and jobs",
  show_and_tell: "Show and tell",
  off_topic: "Off-topic",
};

export const isChatRoomCategory = (value: string | null): value is ChatRoomCategory =>
  CHAT_ROOM_CATEGORIES.some((category) => category === value);
