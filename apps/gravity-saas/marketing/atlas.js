import { channels, count, duration, products, status, timeLabel } from "./month.js";

const paths = {
  content: "M3 4h18v16H3z M8 4v16 M16 4v16 M3 9h5 M3 15h5 M16 9h5 M16 15h5",
  posting: "M3 6h18v15H3z M7 3v6 M17 3v6 M3 11h18 M8 16h3",
  compact: "M4 6h16 M4 12h16 M4 18h16",
  motion: "M4 5l11 7-11 7z M20 5v14",
  back: "M20 12H4 M11 5l-7 7 7 7",
  zoom: "M11 18a7 7 0 1 1 .01 0 M16 16l5 5 M8 11h6 M11 8v6",
  search: "M10 17a7 7 0 1 1 .01 0 M15 15l6 6",
  Reels: "M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4 M3 9h18 M7 3l4 6 M14 3l4 6 M10 12v6l5-3z",
  Shorts: "M10 11l5 3-5 3z M6 13q-5-5 1-8l7-3q6-2 6 4 0 3-3 4 6 4 0 8l-8 4q-7 0-5-6z",
  TikTok: "M13 3h4q0 4 5 5v4q-4 0-5-2v6a7 7 0 1 1-8-7v4a3 3 0 1 0 4 3z",
};
export const icon = (name) =>
  `<svg class="mk-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;

// Original illustrated slates distinguish the source material without loading media.
const skies = [
  ["#5a4859", "#ff995f", "#ffdf89", "#9d5344", "#57384a", "#232538"],
  ["#16524f", "#7fc7a0", "#ffe6a4", "#448480", "#295456", "#102f37"],
  ["#292e65", "#966ca8", "#ffb38d", "#665380", "#343663", "#161f40"],
  ["#1e5681", "#68b8cb", "#fce2a8", "#497b9b", "#2b516d", "#142e48"],
];
export function slate(shoot, id) {
  const [top, mid, light, ridge, hill, ink] = skies[products.indexOf(shoot.product)];
  const n = Number(shoot.id.slice(1)),
    x = 96 + ((n * 13) % 108);
  const trees = Array.from({ length: 31 }, (_, i) => {
    const dx = (i * 37) % 300,
      y = 105 + Math.sin(dx / 72) * 15,
      h = 8 + ((i * 13 + n) % 30);
    return `<path transform="translate(${dx} ${y}) scale(${h / 30})" d="M0-30l-5 15h2l-6 13h7v6h4v-6h7l-6-13h2Z"/>`;
  }).join("");
  const ripples = Array.from(
    { length: 18 },
    (_, i) =>
      `<path stroke="${light}" opacity=".6" d="M${x - ((i * 7) % 26)} ${94 + i * 3}h${4 + ((i * 13) % 29)}"/>`,
  ).join("");
  return `<svg class="mk-slate" viewBox="0 0 300 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${top}"/><stop offset=".46" stop-color="${mid}"/>
    <stop offset=".59" stop-color="${light}"/><stop offset=".62" stop-color="${mid}"/><stop offset="1" stop-color="${top}"/></linearGradient></defs>
    <rect width="300" height="150" fill="url(#${id})"/><circle cx="${x}" cy="53" r="23" fill="${light}"/>
    <path fill="${light}" opacity=".55" d="M10 39l103 3H15z M179 49l97-6-14 6z M0 57l116-3-41 4z"/>
    <path fill="${ridge}" d="M0 72l35-21 25 9 49-31 13 11 10 3 22 22 19-11 19 8 34-29 74 28v31H0z"/>
    <path fill="${light}" opacity=".85" d="M77 49l32-20 13 11 10 3 15 17-33-20 4 9-12-12-8 12 2-8z M202 54l24-21 29 11-26-4-2 8-3-6z"/>
    <path fill="${hill}" d="M0 43l29 17 19-3 47 18 43 12 8 5H0z M300 44l-32 9-20 14-47 11-43 14h142z"/>
    ${ripples}<path fill="${ink}" d="M0 87L99 106l56 23 145-45v66H0z"/>
    <g fill="${ink}">${trees}</g><path d="M94 150l57-20-17-7 16-3-8 4 24 6-39 20" fill="${mid}"/>
    <path fill="${ink}" d="M132 131l2-12-2-10 6-3 4 10-2 1 1 12h-3l-1-8-2 10z"/><circle fill="${ink}" cx="136" cy="105" r="3.4"/>
    </svg>`;
}

const stars = Array.from({ length: 270 }, (_, i) => {
  const x = (i * 1097) % 797,
    y = (i * (i + 611)) % 353;
  return i % 24
    ? `<circle cx="${x}" cy="${y}" r="${(i % 3) * 0.3 + 0.4}" opacity="${0.16 + (i % 5) / 10}"/>`
    : `<path opacity=".7" d="M${x} ${y}m-4 0 3-1 1-4 1 4 3 1-3 1-1 4-1-4Z"/>`;
}).join("");

function target(action, label, x, y, body, classes = "") {
  return `<g role="button" tabindex="0" aria-label="${label}" data-do="${action}" class="mk-target ${classes}"
    transform="translate(${x} ${y})"><title>${label}</title>${body}</g>`;
}
function orbit(rx, ry) {
  return `<ellipse rx="${rx}" ry="${ry}" transform="rotate(-12)" fill="none" stroke="currentColor" stroke-opacity=".45"/>`;
}
function sun(product, amount, selected) {
  return `<circle pointer-events="none" r="76" fill="url(#mk-${product.tone})"/>
    <circle r="23" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="1 4"/>
    <circle r="16" fill="currentColor"/><circle r="11" fill="#fff" opacity=".65"/>
    <rect class="hit" x="-68" y="29" rx="6" width="136" height="42"/>
    <text y="46" class="mk-big">${product.name}</text><text y="62" class="mk-small">${count(amount)} ${amount === 1 ? "shoot" : "shoots"}</text>
    ${selected ? '<circle r="29" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="34 11"/>' : ""}`;
}

function packet(path, i, motion, hold) {
  const line = `<path d="${path}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="${hold ? "3 6" : "7 4"}" opacity=".68"/>`;
  if (hold || !motion) return line;
  return (
    line +
    `<circle fill="currentColor" r="4" opacity=".95"><animateMotion path="${path}" dur="${2.5 + i * 0.3}s" repeatCount="2" fill="freeze"/></circle>`
  );
}

function galaxy(shoots, selected, motion, rows) {
  const centers = [
    [146, 92],
    [449, 79],
    [190, 262],
    [481, 249],
  ];
  const group = products.map((product) => shoots.filter((s) => s.product === product));
  const focus = selected.shoot;
  const active = selected.cut || focus.cuts[0];
  const visibleStages = new Map(rows.map((row) => [row.shoot, status(row)]));
  let [sx, sy] = centers[products.indexOf(focus.product)];
  const systems = products
    .map((product, i) => {
      const [x, y] = centers[i];
      const members = group[i];
      const clusters = product.campaigns
        .map((campaign, c) => {
          const items = members.filter((s) => s.campaign === campaign);
          const rx = c ? 121 : 80,
            ry = c ? 65 : 43;
          const many = items.length > 4;
          const visible = many ? [items.includes(focus) ? focus : items[0]] : items;
          return (
            orbit(rx, ry) +
            visible
              .map((shoot, j) => {
                const a = many ? (c ? 5.83 : 3.15) : [3.15, 4.38, 5.69, 6.79][j] + c * 0.16;
                const dx = rx * Math.cos(a),
                  dy = ry * Math.sin(a);
                const px = Math.round(dx * 0.978 + dy * 0.208),
                  py = Math.round(dy * 0.978 - dx * 0.208);
                if (focus === shoot) [sx, sy] = [x + px, y + py];
                const stage = visibleStages.get(shoot);
                const label = many
                  ? campaign + " · " + items.length + " shoots"
                  : shoot.id + " · " + shoot.title + " · " + campaign;
                return target(
                  many ? "campaign:" + i + "-" + c : "shoot:" + shoot.id,
                  label,
                  px,
                  py,
                  `<circle r="14" fill="transparent" class="node"/>
          <circle r="${focus === shoot ? 12 : 7}" fill="#0e1819" stroke="currentColor" stroke-width="1.5"/>
          <circle r="4" fill="currentColor"/>
          ${[
            [-9, -6],
            [8, -8],
            [10, 3],
            [-6, 8],
          ]
            .map(
              ([cx, cy], k) =>
                `<circle class="${shoot.cuts[k].hold}" cx="${cx}" cy="${cy}" r="2.4" fill="currentColor"/>`,
            )
            .join("")}
          ${many ? `<text y="${c ? 27 : -16}">${items.length}</text>` : ""}`,
                  ["Blocked", "Stalled"].includes(stage) ? stage : "",
                );
              })
              .join("")
          );
        })
        .join("");
      return `<g transform="translate(${x} ${y})" class="${product.tone} ${members.length ? "" : "mk-dim"}">
      ${clusters}${
        members.length
          ? target(
              "product:" + i,
              "Explore " + product.name,
              0,
              0,
              sun(product, members.length, product === focus.product),
            )
          : sun(product, 0, false)
      }</g>`;
    })
    .join("");
  const ports = channels
    .map((name, i) => {
      const y = 97 + i * 78;
      const tally = rows.reduce(
        (n, row) =>
          n + (row.post ? Number(row.post.channel === name) : row.cut ? 1 : row.shoot.cuts.length),
        0,
      );
      const link = `M${sx} ${sy} C${sx + 120} ${sy - 54} 555 ${y} 649 ${y}`;
      const moving =
        motion && status({ shoot: focus, cut: active, post: active.posts[i] }) === "Scheduled";
      return (
        (tally
          ? `<g class="${active.hold || focus.product.tone}">${packet(link, i, moving, active.hold)}</g>`
          : "") +
        target(
          "channel:" + i,
          "Open " + name + " posts",
          710,
          y,
          `<rect class="hit" x="-62" y="-25" width="124" height="50" rx="9"/>
        <path class="mk-icon" d="${paths[name]}" transform="translate(-49 -17)"/>
        <text x="10" y="-4">${name}</text><text y="15" class="mk-small">${count(tally)} ${tally === 1 ? "post" : "posts"}</text>`,
        )
      );
    })
    .join("");
  return ports + systems;
}

function productView(shoots, focus) {
  const product = focus.product;
  return (
    `<g class="${product.tone}"><g transform="translate(395 164)">${orbit(143, 89)}${orbit(239, 134)}
    ${sun(product, shoots.length, true)}</g>` +
    product.campaigns
      .map((campaign, i) => {
        const members = shoots.filter((s) => s.campaign === campaign);
        const x = i ? 642 : 148;
        const start = Math.max(0, Math.floor(members.indexOf(focus) / 5)) * 5;
        return (
          target(
            "campaign:" + products.indexOf(product) + "-" + i,
            "Filter by " + campaign,
            x,
            32,
            `<rect class="hit" x="-126" y="-20" rx="7" width="252" height="40"/>
      <text y="5">${campaign} · ${members.length}</text>`,
          ) +
          members
            .slice(start, start + 5)
            .map((s, j) =>
              target(
                "shoot:" + s.id,
                "Open " + s.title,
                x,
                91 + j * 53,
                `<rect class="hit" x="-126" y="-21" width="252" height="42" rx="7"/>
          <circle class="${status({ shoot: s })}" cx="-108" r="4" fill="currentColor"/>
          <text class="mk-label" y="5" x="-95">${s.title.length > 24 ? s.title.slice(0, 22) + "…" : s.title}</text>`,
                s === focus ? "active" : "",
              ),
            )
            .join("")
        );
      })
      .join("") +
    "</g>"
  );
}

function detail({ shoot, cut, post }, motion) {
  const current = cut || shoot.cuts[0];
  const cy = 65 + shoot.cuts.indexOf(current) * 76;
  const pathsOut = current.posts
    .map((p, i) => {
      const y = 94 + i * 83;
      const stage = status({ shoot, cut: current, post: p });
      return (
        `<g class="${current.hold}">${packet(
          `M494 ${cy} C535 ${cy} 531 ${y} 576 ${y}`,
          i,
          motion && stage === "Scheduled",
          current.hold,
        )}</g>` +
        target(
          "post:" + i,
          "Inspect " + p.channel + " post",
          671,
          y,
          `<rect x="-94" y="-32" width="188" height="64" rx="9" class="hit"/>
        <path class="mk-icon" d="${paths[p.channel]}" transform="translate(-80 -13)"/>
        <text x="-42" class="mk-label" y="-5">${p.channel}</text>
        <text x="-42" class="mk-small mk-label ${stage}" y="15">${current.hold || timeLabel(p.at)}</text>`,
          p === post ? "active" : "",
        )
      );
    })
    .join("");
  const cuts = shoot.cuts
    .map((c, i) => {
      const y = 65 + i * 76;
      return (
        `<path d="M214 177 C265 177 257 ${y} 298 ${y}" stroke="currentColor" opacity="${c === current ? 1 : 0.38}" fill="none"/>` +
        target(
          "cut:" + i,
          "Trace " + c.name,
          396,
          y,
          `<rect x="-98" y="-29" rx="8" class="hit" width="196" height="58"/>
        <text y="-4">${c.name}</text><text y="15" class="mk-small ${c.hold}">${duration(c.seconds)} · ${status({ shoot, cut: c })}</text>`,
          c === current ? "active" : "",
        )
      );
    })
    .join("");
  return `<g class="${shoot.product.tone}">${pathsOut}${cuts}
    ${target(
      "source",
      "Inspect source " + shoot.id,
      118,
      177,
      `<rect x="-100" y="-82" class="hit" width="200" height="164" rx="10"/>
      <svg x="-92" y="-74" width="184" height="92">${slate(shoot, "mk-frame")}</svg>
      <text y="41">${shoot.id} · RAW</text><text y="61" class="mk-small">${duration(shoot.seconds)} · 4K</text>`,
    )}
    </g>`;
}

export function atlas(rows, selected, zoom, motion) {
  const shoots = [...new Set(rows.map((row) => row.shoot))];
  const diagram =
    zoom === "month"
      ? galaxy(shoots, selected, motion, rows)
      : zoom === "product"
        ? productView(shoots, selected.shoot)
        : detail(selected, motion);
  return `<svg class="mk-atlas" viewBox="0 0 790 350" role="group" aria-label="Interactive ${zoom} map">
    <defs>${products
      .map(
        (p) => `<radialGradient id="mk-${p.tone}" class="${p.tone}">
      <stop stop-color="currentColor" stop-opacity=".84"/><stop offset=".5" stop-color="currentColor" stop-opacity=".17"/>
      <stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient>`,
      )
      .join("")}</defs>
    <g fill="#bfd8d1" aria-hidden="true">${stars}</g>${diagram}</svg>`;
}
