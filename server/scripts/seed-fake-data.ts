// scripts/seed-fake-data.ts
// Fills the LOCAL development database with realistic fake content, to see feeds,
// infinite scroll, "Load more comments", guides, journeys and GitHub cards with volume.
//
//   pnpm seed:fake          removes any earlier fake data, then adds a fresh set
//   pnpm seed:fake:remove   removes the fake data only
//
// What is fake, and nothing else, is removed:
//   - accounts whose email ends in @seed.farfarmland.test (they have no password and no
//     OAuth link, so nobody can log in as them),
//   - the posts they wrote (with their images, steps, sections, journey entries,
//     comments, likes and saves),
//   - seed tags that no post uses any more.
// Fake accounts only like, save, follow and comment on fake posts, so removing them never
// leaves a "Deleted user" behind on your own content.
//
// Pictures are Pexels photos (allowed in next.config) recorded with a public_id that
// starts with "seed/": nothing is uploaded to Cloudinary. Deleting a fake post through
// the app logs a harmless "orphan in Cloudinary" line for those ids.
//
// It refuses to run unless NODE_ENV is "development" and MIGRATION_DATABASE_URL points at
// this machine (like reset-db.ts). The same data comes out on every run (fixed random seed).

import { inspect } from "node:util";
import pg from "pg";

const SEED_EMAIL_DOMAIN = "seed.farfarmland.test";
const SEED_PUBLIC_ID_PREFIX = "seed/";
const localHosts = ["localhost", "127.0.0.1", "::1", "[::1]"];

// ---------------------------------------------------------------- safety checks

const nodeEnv = process.env["NODE_ENV"]?.trim() || "";
if (nodeEnv !== "development") {
  process.stderr.write(
    `Refusing to seed: NODE_ENV is "${nodeEnv}". This only runs when NODE_ENV=development.\n`,
  );
  process.exit(1);
}

const databaseUrl = process.env["MIGRATION_DATABASE_URL"]?.trim() || "";
if (databaseUrl === "") {
  process.stderr.write("MIGRATION_DATABASE_URL is not set. Add the local database URL to .env.\n");
  process.exit(1);
}

let parsedUrl: URL;
try {
  parsedUrl = new URL(databaseUrl);
} catch (err) {
  // The URL is never logged: it contains the database password.
  process.stderr.write(
    `[SEED] MIGRATION_DATABASE_URL could not be read as a URL: ${inspect(err, { depth: null })}\n`,
  );
  process.exit(1);
}
if (!localHosts.includes(parsedUrl.hostname)) {
  process.stderr.write(
    `Refusing to seed: the database is on "${parsedUrl.hostname}", not on this machine.\n`,
  );
  process.exit(1);
}

const removeOnly = process.argv.includes("--remove");

// ---------------------------------------------------------------- random, but repeatable

let randomState = 20261217;
const random = (): number => {
  // mulberry32
  randomState = (randomState + 0x6d2b79f5) | 0;
  let t = Math.imul(randomState ^ (randomState >>> 15), 1 | randomState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1));
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
const pickSome = <T>(items: readonly T[], count: number): T[] => {
  const pool = [...items];
  const chosen: T[] = [];
  while (chosen.length < count && pool.length > 0) {
    chosen.push(pool.splice(Math.floor(random() * pool.length), 1)[0] as T);
  }
  return chosen;
};
const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const DAY_MS = 24 * 60 * 60 * 1000;
const now = Date.now();
const daysAgo = (days: number): Date => new Date(now - days * DAY_MS - between(0, DAY_MS - 1));

// ---------------------------------------------------------------- material

// Pexels photos checked to exist (images.pexels.com is allowed by next.config).
const PEXELS_IDS = [
  2132250, 974314, 1595108, 2252584, 1268101, 248880, 1459339, 2132171, 1181675, 1181244, 2165688,
  416978, 5726794, 2280571, 2132227, 4207892, 1300510, 2933243, 442116, 3912976, 1462935, 3825581,
  4709363, 1595104, 265216, 1029757, 1166209, 2280291, 6370385, 5016285, 1084540, 5682997, 2008245,
  2922475, 3046883, 3775978, 1112080, 5113984, 7976169, 5442946, 4448010, 6699693, 4105797, 7366885,
  2230778, 7672593, 7583627, 3523865, 6333366, 3178380, 6138285, 1040969, 4629133, 7469084, 4466243,
  6480274, 2080542, 6042491, 2705633, 3773404, 5623543, 6215518, 7485606, 5219882, 1804161, 4797596,
  5027568, 3166819, 5560482, 3777764, 5072507, 2157965, 3554073, 4624621, 7147543, 3518540, 6216088,
  7589372, 6614873, 3894300, 5448695, 5271532, 6874810, 4864411, 3608053,
];
const pexelsUrl = (id: number): string =>
  `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=1200`;

// Real public repositories, so the project GitHub cards show real data.
const GITHUB_REPOS = [
  "https://github.com/FarmBot/Farmbot-Web-App",
  "https://github.com/node-red/node-red",
  "https://github.com/espressif/arduino-esp32",
  "https://github.com/home-assistant/core",
  "https://github.com/influxdata/telegraf",
  "https://github.com/grafana/grafana",
  "https://github.com/openfoodfacts/openfoodfacts-server",
  "https://github.com/esphome/esphome",
  "https://github.com/arendst/Tasmota",
  "https://github.com/thingsboard/thingsboard",
  "https://github.com/eclipse-mosquitto/mosquitto",
];

const PEOPLE = [
  ["Amara Okafor", "Agronomist and sensor tinkerer", "Kigali, Rwanda"],
  ["Jonas Becker", "Embedded developer", "Munich, Germany"],
  ["Lucía Fernández", "Irrigation engineer", "Valencia, Spain"],
  ["Kwame Mensah", "Smallholder farmer and maker", "Kumasi, Ghana"],
  ["Priya Raman", "Data scientist for crop yields", "Pune, India"],
  ["Ethan Walker", "Hydroponics hobbyist", "Portland, USA"],
  ["Mei Chen", "Greenhouse automation lead", "Chengdu, China"],
  ["Diego Alvarez", "Drone mapping specialist", "Mendoza, Argentina"],
  ["Fatima Zahra", "Soil scientist", "Rabat, Morocco"],
  ["Noah Kimani", "Full-stack developer", "Nairobi, Kenya"],
  ["Sofia Rossi", "Beekeeper and IoT student", "Bologna, Italy"],
  ["Liam O'Brien", "Dairy farm technician", "Cork, Ireland"],
  ["Aiko Tanaka", "Vertical farming researcher", "Osaka, Japan"],
  ["Mateus Silva", "Agritech startup founder", "Campinas, Brazil"],
  ["Grace Mutoni", "Extension officer", "Huye, Rwanda"],
  ["Oliver Hughes", "Electronics teacher", "Leeds, UK"],
  ["Hana Novak", "Open hardware designer", "Brno, Czechia"],
  ["Samuel Osei", "Poultry farm manager", "Accra, Ghana"],
  ["Elena Petrova", "Machine learning engineer", "Sofia, Bulgaria"],
  ["Ravi Patel", "Solar pump installer", "Ahmedabad, India"],
  ["Chloé Martin", "Permaculture designer", "Lyon, France"],
  ["Tomás Herrera", "Weather station builder", "Bogotá, Colombia"],
  ["Nia Johnson", "Food systems writer", "Atlanta, USA"],
  ["Yusuf Demir", "Firmware developer", "Izmir, Turkey"],
] as const;

const TAGS = [
  "arduino", "esp32", "raspberry-pi", "iot", "sensors", "irrigation", "hydroponics", "soil",
  "weather", "solar", "drones", "python", "javascript", "typescript", "node-js", "react",
  "machine-learning", "data", "mqtt", "lora", "greenhouse", "beekeeping", "livestock",
  "permaculture", "open-hardware", "3d-printing", "pcb", "low-power", "dashboard", "grafana",
] as const;

const TOPICS = [
  { name: "soil moisture monitoring", tags: ["sensors", "soil", "arduino"] },
  { name: "drip irrigation control", tags: ["irrigation", "esp32", "iot"] },
  { name: "greenhouse climate control", tags: ["greenhouse", "sensors", "raspberry-pi"] },
  { name: "a solar powered weather station", tags: ["weather", "solar", "low-power"] },
  { name: "hydroponic nutrient dosing", tags: ["hydroponics", "python", "sensors"] },
  { name: "beehive weight tracking", tags: ["beekeeping", "lora", "iot"] },
  { name: "crop yield prediction", tags: ["machine-learning", "python", "data"] },
  { name: "livestock water troughs", tags: ["livestock", "lora", "low-power"] },
  { name: "drone field mapping", tags: ["drones", "data", "python"] },
  { name: "a farm sensor dashboard", tags: ["dashboard", "grafana", "mqtt"] },
  { name: "LoRa sensor networks", tags: ["lora", "iot", "low-power"] },
  { name: "frost alerts for orchards", tags: ["weather", "mqtt", "node-js"] },
  { name: "a compost temperature logger", tags: ["sensors", "arduino", "data"] },
  { name: "chicken coop automation", tags: ["livestock", "esp32", "3d-printing"] },
  { name: "rainwater tank levels", tags: ["sensors", "solar", "iot"] },
  { name: "a plant disease classifier", tags: ["machine-learning", "python", "raspberry-pi"] },
] as const;

const TITLES: Record<string, readonly string[]> = {
  PROJECT: ["Building {t} on a budget", "Open source {t}: version 2", "{T} for our cooperative", "My weekend build: {t}"],
  GUIDE: ["How to set up {t}", "A beginner's guide to {t}", "Step by step: {t}", "{T} from scratch"],
  BLOG: ["What a season of {t} taught me", "Why I finally tried {t}", "Notes from a year of {t}", "Mistakes I made with {t}"],
  ARTICLE: ["The economics of {t}", "{T}: what the research says", "Is {t} worth it for small farms?", "A closer look at {t}"],
  RESOURCE: ["Parts list and wiring for {t}", "Free templates for {t}", "The best tools for {t}", "Datasheets and links: {t}"],
  SHOWCASE: ["{T}, finished and in the field", "Photos: our {t} build", "{T} after six months outside", "Show and tell: {t}"],
  DISCUSSION: ["How do you handle {t}?", "{T}: which sensors do you trust?", "Is anyone else working on {t}?", "Help wanted: {t} keeps failing"],
};
const CATEGORY_WEIGHTS: [string, number][] = [
  ["PROJECT", 22], ["GUIDE", 14], ["BLOG", 20], ["ARTICLE", 14], ["RESOURCE", 10], ["SHOWCASE", 10], ["DISCUSSION", 10],
];

const SENTENCES = [
  "We started with a single sensor on one bed and grew from there.",
  "The hardest part was not the electronics but keeping everything dry through the rainy season.",
  "Readings every ten minutes turned out to be plenty; every minute only drained the battery.",
  "Calibrate in the soil you actually farm, not in a cup of tap water.",
  "A cheap enclosure with a drip loop on every cable saved us more trouble than any code change.",
  "The data showed our morning watering was mostly evaporating before noon.",
  "Neighbours started asking for the same setup once they saw the dashboard on a phone.",
  "Solar sizing is easy to get wrong: plan for the cloudiest week, not the average one.",
  "We log everything to a small database and keep only daily summaries after a month.",
  "If a reading looks impossible, store it anyway and flag it; you will want it later.",
  "Most of the cost ended up in cables, connectors and mounting, not in the boards.",
  "Over-the-air updates mean you never have to climb that pole again.",
  "Our yield went up, but the bigger win was the time we stopped spending checking by hand.",
  "Ask the people who will use it what they need before writing a single line of code.",
  "Keep a paper log next to the system for the first month and compare.",
];

const CODE_SAMPLES = [
  {
    language: "cpp",
    code: `#include <Arduino.h>\n\nconst int SENSOR_PIN = 34;\nconst int DRY = 3200, WET = 1400;\n\nvoid setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  int raw = analogRead(SENSOR_PIN);\n  int percent = map(raw, DRY, WET, 0, 100);\n  Serial.printf("moisture: %d%%\\n", constrain(percent, 0, 100));\n  delay(600000); // every 10 minutes\n}`,
  },
  {
    language: "python",
    code: `import json\nimport paho.mqtt.client as mqtt\n\ndef on_message(client, userdata, msg):\n    reading = json.loads(msg.payload)\n    if reading["temperature"] < 2:\n        print("Frost warning for", reading["field"])\n\nclient = mqtt.Client()\nclient.on_message = on_message\nclient.connect("localhost", 1883)\nclient.subscribe("farm/+/climate")\nclient.loop_forever()`,
  },
  {
    language: "javascript",
    code: `const readings = await fetch("/api/fields/12/readings?days=7").then((r) => r.json());\n\nconst daily = Object.groupBy(readings, (r) => r.takenAt.slice(0, 10));\nfor (const [day, values] of Object.entries(daily)) {\n  const avg = values.reduce((sum, v) => sum + v.moisture, 0) / values.length;\n  console.log(day, avg.toFixed(1) + "%");\n}`,
  },
  {
    language: "bash",
    code: `# Flash the firmware and watch the serial output\npio run --target upload\npio device monitor --baud 115200`,
  },
  {
    language: "yaml",
    code: `sensor:\n  - platform: adc\n    pin: GPIO34\n    name: "Bed 3 moisture"\n    update_interval: 10min\n    filters:\n      - calibrate_linear:\n          - 3.2 -> 0.0\n          - 1.4 -> 100.0`,
  },
];

const HEADINGS = [
  "Why we built it", "What you need", "Wiring it up", "The code", "Testing in the field",
  "What went wrong", "Results so far", "Costs", "Next steps", "Lessons learned",
];

const COMMENTS = [
  "This is exactly what I needed for our plot, thank you for sharing!",
  "How long does the battery last with that sampling interval?",
  "Great write-up. Did you have any trouble with corrosion on the probes?",
  "We tried something similar and the capacitive sensors held up much better.",
  "Could you share the enclosure files? I'd love to print one.",
  "The dashboard looks fantastic. Is it Grafana?",
  "I'm going to try this with my students next term.",
  "What range are you getting with LoRa through the trees?",
  "Brilliant. The tip about drip loops saved me a headache.",
  "Have you compared this with a commercial system on cost?",
  "Does this work with a Raspberry Pi Zero too?",
  "Thanks for documenting the failures as well, that's the useful part.",
  "Following this, really curious how the next season goes.",
  "Which solar panel size did you settle on?",
  "We had the same frost problem last spring. Alerts would have saved half the crop.",
];
const REPLIES = [
  "Good question, about four months on two 18650 cells.",
  "Yes, I'll upload them this weekend.",
  "It is Grafana with an InfluxDB behind it.",
  "Around 2 km in the open, maybe 600 m through the orchard.",
  "Agreed, the capacitive ones are worth the extra cost.",
  "Thanks! Let me know how it goes with your class.",
  "A 10 W panel has been enough even in the rainy months.",
  "I haven't tried the Zero, but it should be fine for this load.",
];

// ---------------------------------------------------------------- content builders

const paragraph = (count: number): string => `<p>${pickSome(SENTENCES, count).map(escapeHtml).join(" ")}</p>`;

const codeBlock = (): string => {
  const sample = pick(CODE_SAMPLES);
  return `<pre><code class="language-${sample.language}">${escapeHtml(sample.code)}</code></pre>`;
};

const buildContent = (category: string, topic: string): string => {
  const parts: string[] = [paragraph(3)];
  const headings = pickSome(HEADINGS, between(3, 5));
  for (const [index, heading] of headings.entries()) {
    parts.push(`<h2>${escapeHtml(heading)}</h2>`);
    parts.push(paragraph(between(2, 4)));
    if (index === 0) {
      parts.push(
        `<ul>${pickSome(["An ESP32 or Arduino board", "A capacitive soil sensor", "A weatherproof box", "A 10 W solar panel", "Two 18650 cells", "A LoRa module", "Some patience"], 4).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`,
      );
    }
    if (index === 1 && ["PROJECT", "GUIDE", "RESOURCE", "ARTICLE"].includes(category)) {
      parts.push(codeBlock());
    }
    if (index === 2 && random() < 0.5) {
      parts.push(`<blockquote><p>${escapeHtml(pick(SENTENCES))}</p></blockquote>`);
    }
  }
  if (category === "DISCUSSION") {
    parts.push(`<p>How are you approaching ${escapeHtml(topic)}? I'd love to hear what has worked for you.</p>`);
  }
  return parts.join("");
};

const makeTitle = (category: string, topic: string): string => {
  const pattern = pick(TITLES[category] ?? TITLES["BLOG"]!);
  const capitalised = topic.charAt(0).toUpperCase() + topic.slice(1);
  return pattern.replace("{t}", topic).replace("{T}", capitalised);
};

// ---------------------------------------------------------------- remove

const removeSeedData = async (client: pg.Client): Promise<void> => {
  const seedUsers = await client.query<{ id: string }>(
    "SELECT id FROM users WHERE email LIKE $1",
    [`%@${SEED_EMAIL_DOMAIN}`],
  );
  const seedUserIds = seedUsers.rows.map((row) => row.id);
  if (seedUserIds.length === 0) {
    process.stdout.write("No fake data found.\n");
    return;
  }

  // Posts first: their images, tags links, steps, sections, journey entries, comments,
  // likes and saves go with them (ON DELETE CASCADE).
  const deletedPosts = await client.query("DELETE FROM posts WHERE author_id = ANY ($1::uuid[])", [seedUserIds]);
  // Then the accounts (follows, likes and saves they made go with them).
  const deletedUsers = await client.query("DELETE FROM users WHERE id = ANY ($1::uuid[])", [seedUserIds]);
  // Seed tags nobody uses any more (no post and no opportunity).
  const deletedTags = await client.query(
    `DELETE FROM tags t
      WHERE t.name = ANY ($1::text[])
        AND NOT EXISTS (SELECT 1 FROM post_tags pt WHERE pt.tag_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM opportunity_tags ot WHERE ot.tag_id = t.id)`,
    [[...TAGS]],
  );
  process.stdout.write(
    `Removed ${deletedPosts.rowCount ?? 0} fake posts, ${deletedUsers.rowCount ?? 0} fake accounts and ${deletedTags.rowCount ?? 0} unused seed tags.\n`,
  );
};

// ---------------------------------------------------------------- seed

const seed = async (client: pg.Client): Promise<void> => {
  // ---- accounts
  const userIds: string[] = [];
  for (const [index, person] of PEOPLE.entries()) {
    const [displayName, title, location] = person;
    const username = displayName
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z]+/g, ".")
      .replace(/^\.|\.$/g, "")
      .slice(0, 20)
      .replace(/\.$/, "");
    const avatarNumber = (index % 70) + 1;
    const joined = daysAgo(between(170, 420));
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users (email, email_verified_at, username, display_name, bio, title, location,
                          avatar_url, avatar_public_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $2, $2)
       RETURNING id`,
      [
        `${username.replaceAll(".", "-")}@${SEED_EMAIL_DOMAIN}`,
        joined,
        username,
        displayName,
        `${title}. Sharing what works (and what doesn't) on real farms.`,
        title,
        location,
        `https://i.pravatar.cc/300?img=${avatarNumber}`,
        `${SEED_PUBLIC_ID_PREFIX}avatar-${avatarNumber}`,
      ],
    );
    userIds.push(inserted.rows[0]!.id);
  }

  // ---- follows
  let followsCount = 0;
  for (const followerId of userIds) {
    for (const followeeId of pickSome(userIds, between(3, 10))) {
      if (followeeId === followerId) continue;
      await client.query(
        "INSERT INTO follows (follower_id, followee_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [followerId, followeeId, daysAgo(between(1, 160))],
      );
      followsCount += 1;
    }
  }

  // ---- tags
  await client.query("INSERT INTO tags (name) SELECT unnest($1::text[]) ON CONFLICT (name) DO NOTHING", [[...TAGS]]);
  const tagRows = await client.query<{ id: string; name: string }>("SELECT id, name FROM tags WHERE name = ANY ($1::text[])", [[...TAGS]]);
  const tagIdByName = new Map(tagRows.rows.map((row) => [row.name, row.id]));

  // ---- posts
  const POST_COUNT = 180;
  const weightTotal = CATEGORY_WEIGHTS.reduce((sum, [, weight]) => sum + weight, 0);
  let commentsCount = 0;
  let stepsCount = 0;
  let journeyCount = 0;
  const busyPosts = new Set([3, 11, 27]); // get 45+ comments ("Load more comments")

  for (let postIndex = 0; postIndex < POST_COUNT; postIndex++) {
    let roll = random() * weightTotal;
    let category = "BLOG";
    for (const [name, weight] of CATEGORY_WEIGHTS) {
      roll -= weight;
      if (roll < 0) {
        category = name;
        break;
      }
    }
    const topic = pick(TOPICS);
    const authorId = pick(userIds);
    const createdAt = daysAgo(between(0, 150));
    const title = makeTitle(category, topic.name).slice(0, 150);
    const description = `${pick(SENTENCES)} ${pick(SENTENCES)}`.slice(0, 300);
    const content = buildContent(category, topic.name);
    const githubLink = category === "PROJECT" ? pick(GITHUB_REPOS) : random() < 0.1 ? pick(GITHUB_REPOS) : null;
    const externalLink = random() < 0.25 ? "https://www.fao.org/digital-agriculture/en/" : null;

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO posts (author_id, category, title, description, content, external_link, github_link,
                          created_at, updated_at, published_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $8)
       RETURNING id`,
      [authorId, category, title, description, content, externalLink, githubLink, createdAt],
    );
    const postId = inserted.rows[0]!.id;

    // Popularity drives views, likes, saves and comments together.
    const popularity = busyPosts.has(postIndex) ? 1 : random() ** 2;
    await client.query(
      "INSERT INTO post_stats (post_id, views_count, shares_count) VALUES ($1, $2, $3)",
      [postId, Math.floor(popularity * 4000) + between(5, 60), Math.floor(popularity * 40)],
    );

    // Pictures
    const pictureIds = pickSome(PEXELS_IDS, between(1, 3));
    for (const [position, pexelsId] of pictureIds.entries()) {
      await client.query(
        `INSERT INTO post_images (post_id, url, public_id, width, height, position)
         VALUES ($1, $2, $3, 1200, 800, $4)`,
        [postId, pexelsUrl(pexelsId), `${SEED_PUBLIC_ID_PREFIX}pexels-${pexelsId}-${postIndex}`, position],
      );
    }

    // Tags: the topic's own plus one or two more.
    const tagNames = [...new Set([...topic.tags, ...pickSome(TAGS, between(0, 2))])].slice(0, 5);
    for (const tagName of tagNames) {
      await client.query("INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
        postId,
        tagIdByName.get(tagName),
      ]);
    }

    // Likes and saves (counters are kept by triggers).
    const others = userIds.filter((id) => id !== authorId);
    for (const userId of pickSome(others, Math.floor(popularity * others.length))) {
      await client.query("INSERT INTO post_likes (user_id, post_id, created_at) VALUES ($1, $2, $3)", [
        userId,
        postId,
        new Date(createdAt.getTime() + between(1, 20) * 3600_000),
      ]);
    }
    for (const userId of pickSome(others, Math.floor(popularity * others.length * 0.4))) {
      await client.query("INSERT INTO post_saves (user_id, post_id, created_at) VALUES ($1, $2, $3)", [
        userId,
        postId,
        new Date(createdAt.getTime() + between(1, 40) * 3600_000),
      ]);
    }

    // Comments, with some replies (counters are kept by triggers).
    let topLevel = Math.floor(popularity * 10) + between(0, 3);
    if (busyPosts.has(postIndex)) topLevel = between(45, 60);
    if (category === "DISCUSSION") topLevel += between(2, 6);
    let commentTime = createdAt.getTime();
    for (let c = 0; c < topLevel; c++) {
      commentTime += between(10, 600) * 60_000;
      const commenter = pick(userIds);
      const comment = await client.query<{ id: string }>(
        `INSERT INTO comments (post_id, author_id, depth, body, created_at, updated_at)
         VALUES ($1, $2, 1, $3, $4, $4) RETURNING id`,
        [postId, commenter, pick(COMMENTS), new Date(Math.min(commentTime, now))],
      );
      commentsCount += 1;
      const commentId = comment.rows[0]!.id;
      for (const likerId of pickSome(others, between(0, 4))) {
        await client.query("INSERT INTO comment_likes (user_id, comment_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
          likerId,
          commentId,
        ]);
      }
      if (random() < 0.35) {
        // Each reply answers either the comment or the reply before it (a short thread).
        let parentId = commentId;
        let parentDepth = 1;
        const replyCount = between(1, 3);
        for (let r = 0; r < replyCount; r++) {
          commentTime += between(5, 240) * 60_000;
          const reply = await client.query<{ id: string }>(
            `INSERT INTO comments (post_id, parent_id, author_id, depth, body, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
            [postId, parentId, r === 0 ? authorId : pick(userIds), parentDepth + 1, pick(REPLIES), new Date(Math.min(commentTime, now))],
          );
          commentsCount += 1;
          if (random() < 0.5 && parentDepth + 1 < 4) {
            parentId = reply.rows[0]!.id;
            parentDepth = parentDepth + 1;
          }
        }
      }
    }

    // Guides: steps and sections.
    if (category === "GUIDE") {
      const stepTotal = between(3, 5);
      for (let s = 1; s <= stepTotal; s++) {
        const step = await client.query<{ id: string }>(
          `INSERT INTO guide_steps (post_id, title, description, position, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
          [postId, pick(HEADINGS), paragraph(2), s, createdAt],
        );
        stepsCount += 1;
        const sectionTotal = between(2, 3);
        for (let n = 1; n <= sectionTotal; n++) {
          const withPicture = random() < 0.4;
          const pexelsId = pick(PEXELS_IDS);
          const sectionContent = [paragraph(3), n === 2 ? codeBlock() : "", paragraph(2)].join("");
          await client.query(
            `INSERT INTO guide_sections (step_id, title, content, image_url, image_public_id, image_width, image_height,
                                         position, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
            [
              step.rows[0]!.id,
              pick(HEADINGS),
              sectionContent,
              withPicture ? pexelsUrl(pexelsId) : null,
              withPicture ? `${SEED_PUBLIC_ID_PREFIX}section-${pexelsId}-${postIndex}-${s}-${n}` : null,
              withPicture ? 1200 : null,
              withPicture ? 800 : null,
              n,
              createdAt,
            ],
          );
        }
      }
    }

    // Projects: a journey (changelog).
    if (category === "PROJECT") {
      const entryTotal = between(3, 7);
      const entryCategories = ["FEATURE", "BUG_FIX", "REFACTOR", "DEPLOYMENT", "DOCUMENTATION", "CHORE", "OTHER"];
      const entryTitles = ["First working prototype", "Moved to solar power", "Fixed sensor drift", "Added the dashboard", "Weatherproof enclosure", "Over-the-air updates", "Documentation for builders", "Second field deployment"];
      const firstDay = between(60, 150);
      for (let e = 0; e < entryTotal; e++) {
        const entryDay = Math.max(0, firstDay - Math.floor(((e + 1) * firstDay) / (entryTotal + 1)));
        await client.query(
          `INSERT INTO project_journey_entries (post_id, version, entry_date, title, description, category, link_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            postId,
            `v0.${e + 1}.0`,
            new Date(now - entryDay * DAY_MS).toISOString().slice(0, 10),
            entryTitles[e % entryTitles.length],
            `${pick(SENTENCES)} ${pick(SENTENCES)}`,
            pick(entryCategories),
            random() < 0.4 ? githubLink : null,
          ],
        );
        journeyCount += 1;
      }
    }
  }

  process.stdout.write(
    `Added ${userIds.length} fake accounts (${followsCount} follows), ${POST_COUNT} posts, ${commentsCount} comments, ${stepsCount} guide steps and ${journeyCount} journey entries.\n`,
  );
};

// ---------------------------------------------------------------- run

const client = new pg.Client({ connectionString: databaseUrl });
try {
  await client.connect();
} catch (err) {
  process.stderr.write(`[SEED] Connecting to the database failed: ${inspect(err, { depth: null })}\n`);
  process.exit(1);
}

try {
  await client.query("BEGIN");
  await removeSeedData(client);
  if (!removeOnly) {
    await seed(client);
  }
  await client.query("COMMIT");
  process.stdout.write(removeOnly ? "Done.\n" : "Done. Open the app and scroll.\n");
} catch (err) {
  process.stderr.write(`[SEED] Failed, nothing was changed: ${inspect(err, { depth: null })}\n`);
  try {
    await client.query("ROLLBACK");
  } catch (rollbackError) {
    process.stderr.write(`[SEED] ROLLBACK failed: ${inspect(rollbackError, { depth: null })}\n`);
  }
  process.exitCode = 1;
} finally {
  await client.end();
}
