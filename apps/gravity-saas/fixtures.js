/** @typedef {import('./contracts.js').Workspace} Workspace */
/** @type {readonly Workspace[]} */
export const workspaces = [
  { id: 'blank', name: 'Blank workspace', kind: 'empty', description: 'A clean workspace for a new company.', projects: [] },
  { id: 'fictional', name: 'Fieldwork Studio', kind: 'fictional', description: 'A fictional team building tools for the outdoors.', projects: [
    { id: 'atlas', name: 'Trail Atlas', category: 'Product', description: 'An offline field guide for finding and saving hiking routes.' },
    { id: 'notes', name: 'Field Notes', category: 'Product', description: 'A lightweight journal for trip reports and trail conditions.' },
  ] },
  { id: 'example', name: 'Four-project example', kind: 'read-only', description: 'A read-only sample of the portfolio. Project names are shown with fictional descriptions.', projects: [
    { id: 'battlepopes', name: 'Battlepopes: Delve', category: 'Game', description: 'A sample view of a game team’s work.' },
    { id: 'delve', name: 'Slaynville: Delve', category: 'Game', description: 'A sample view of a 3D game team’s work.' },
    { id: 'classic', name: 'Slaynville 2D', category: 'Game', description: 'A sample view of a classic online game team’s work.' },
    { id: 'gravity', name: 'Gravity Engine', category: 'Tools', description: 'A sample view of a team building development tools.' },
  ] },
];
