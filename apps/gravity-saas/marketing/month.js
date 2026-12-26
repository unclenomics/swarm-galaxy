// The clock and every schedule are UTC. Each simulation owns its own objects.
export const clock = "2026-09-12T12:00";
export const channels = ["Reels", "Shorts", "TikTok"];
export const products = [
  { name: "Trail Atlas", campaigns: ["Go off grid", "First light"], tone: "gold" },
  { name: "Field Notes", campaigns: ["The field journal", "Last light"], tone: "mint" },
  { name: "Beacon", campaigns: ["Find your way", "Night signal"], tone: "lilac" },
  { name: "Tidewatch", campaigns: ["High water", "Blue hours"], tone: "blue" },
];

const titles = [
  "Switchback test",
  "Pressing alpine flowers",
  "The last marker",
  "Slack water",
  "The trailhead",
  "A page in the rain",
  "After dark",
  "Waves at West Point",
  "Three ridge routes",
  "Cabin log",
  "Signal at the summit",
  "Reading the swell",
  "Moraine sunrise",
  "Sketching the pass",
  "Lookout relay",
  "The rock pools",
  "Cloudline crossing",
  "A season in ink",
  "Signal through fog",
  "Harbor lights",
  "Offline in the valley",
  "Dusk field study",
  "Finding base camp",
  "Bluff at dawn",
  "Walking the divide",
  "The cedar index",
  "A light on the lake",
  "Moonrise at sea",
  "Beyond the tree line",
  "Last page of summer",
];
const edits = [
  ["Opening hook", "Route reveal", "Feature demo", "Field story"],
  ["Page turn", "Quick sketch", "Journal tutorial", "Studio diary"],
  ["Signal test", "Gear check", "Setup guide", "Night story"],
  ["Wave loop", "Tide tip", "Forecast guide", "Coastal story"],
];
const pad = (n) => String(n).padStart(2, "0");
export const timeLabel = (at) => "Sep " + at.slice(8, 10) + " · " + at.slice(11);
export const duration = (seconds) => pad(Math.floor(seconds / 60)) + ":" + pad(seconds % 60);
export const count = (n) => n.toLocaleString("en-US");
export const money = (cents) =>
  "$" +
  (cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });

export function seedMonth(size = 30) {
  return Array.from({ length: size }, (_, index) => {
    const product = products[index % 4];
    const titleIndex = index % 28;
    const day = (index % 30) + 1;
    const id = "S" + String(index + 1).padStart(3, "0");
    // Each shoot owns four distinct channel slots, even in the 1,000-shoot sample.
    const cuts = edits[index % 4].map((name, i) => {
      const key = index * 4 + i;
      const hold = day < 13 ? "" : key % 17 === 0 ? "Blocked" : key % 13 === 10 ? "Stalled" : "";
      const posts = channels.map((channel, j) => {
        const minute = 480 + 165 * i + 35 * j + Math.floor(index / 30);
        return {
          channel,
          at: `2026-09-${pad(day)}T${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`,
        };
      });
      return { id: id + "-" + (i + 1), name, seconds: [8, 15, 30, 45][i], hold, posts };
    });
    return {
      id,
      product,
      campaign: product.campaigns[Math.floor(index / 4) % 2],
      title:
        index < 30 ? titles[index] : titles[titleIndex] + " · Take " + (1 + Math.floor(index / 28)),
      captured: new Date(Date.UTC(2026, 8, Math.min(9, day - 6))).toISOString().slice(0, 10),
      seconds: 123 + ((index * 47) % 362),
      unused: [2, 0, 1, 0, 0, 3, 0][index % 7],
      cost: 4200 + ((index * 725) % 10500),
      cuts,
    };
  });
}

export function status({ shoot, cut, post }) {
  if (!cut) {
    const stages = shoot.cuts.map((c) => status({ shoot, cut: c }));
    return ["Stalled", "Blocked", "Scheduled", "Posted"].find((s) => stages.includes(s));
  }
  if (cut.hold) return cut.hold;
  return (post ? post.at <= clock : cut.posts.every((p) => p.at <= clock)) ? "Posted" : "Scheduled";
}

export function rowsFor(shoots, unit) {
  if (unit === "shoots") return shoots.map((shoot) => ({ shoot }));
  return shoots.flatMap((shoot) =>
    shoot.cuts.flatMap((cut) =>
      unit === "cuts" ? [{ shoot, cut }] : cut.posts.map((post) => ({ shoot, cut, post })),
    ),
  );
}

export function totals(shoots) {
  const cuts = shoots.flatMap((s) => s.cuts);
  return {
    shoots: shoots.length,
    cuts: cuts.length,
    posts: cuts.reduce((n, c) => n + c.posts.length, 0),
    Stalled: cuts.filter((c) => c.hold === "Stalled").length,
    Blocked: cuts.filter((c) => c.hold === "Blocked").length,
    unused: shoots.reduce((n, s) => n + s.unused, 0),
    spend: shoots.reduce((n, s) => n + s.cost, 0),
  };
}

export function matches({ shoot, cut, post }, filter, query) {
  if (filter === "Unused" && !shoot.unused) return false;
  if (filter && filter !== "Unused" && status({ shoot, cut, post }) !== filter) return false;
  return (
    !query ||
    [
      shoot.id,
      shoot.title,
      shoot.product.name,
      shoot.campaign,
      cut?.name,
      cut?.id,
      post?.channel,
      post?.at,
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );
}

export function sortRows(rows, field, direction) {
  const value = ({ shoot, cut, post }) => {
    switch (field) {
      case "title":
        return shoot.title;
      case "product":
        return shoot.product.name;
      case "stage":
        return status({ shoot, cut, post });
      case "channel":
        return post.channel;
      case "cut":
        return cut.name;
      case "at":
        return post.at;
      case "cost":
        return shoot.cost;
      case "captured":
        return shoot.captured;
      default:
        return Number(shoot.id.slice(1));
    }
  };
  return rows.sort((a, b) => {
    const x = value(a),
      y = value(b);
    return direction * (x < y ? -1 : x > y ? 1 : 0);
  });
}

// Return a reason without mutating the simulation on a rejected move.
export function movePost(shoots, { shoot, cut, post }, at) {
  if (!cut.posts.includes(post) || cut.hold || post.at <= clock)
    return "Only scheduled posts can move.";
  if (!/^2026-09-(0[1-9]|[12]\d|30)T([01]\d|2[0-3]):[0-5]\d$/.test(at) || at <= clock) {
    return "Choose a time after Sep 12 at 12:00 UTC and before October.";
  }
  if (at.slice(0, 10) < shoot.captured)
    return "Choose a date on or after the shoot on " + shoot.captured + ".";
  if (at === post.at) return "Choose a different time for this post.";
  if (
    shoots.some((s) =>
      s.cuts.some((c) => c.posts.some((p) => p.channel === post.channel && p.at === at)),
    )
  ) {
    return post.channel + " already has a post at that time. Try another minute.";
  }
  post.at = at;
  return "";
}
