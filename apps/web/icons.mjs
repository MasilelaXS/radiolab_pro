/* Feather v4.29.1 — original MIT SVG paths, also distributed as React Icons Fi.
The MIT License (MIT)

Copyright (c) 2013-2023 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
const shapes={
  "radio": "<circle cx=\"12\" cy=\"12\" r=\"2\" /> <path d=\"M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14\" />",
  "grid": "<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" /> <rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" /> <rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" /> <rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" />",
  "power": "<path d=\"M18.36 6.64a9 9 0 1 1-12.73 0\" /> <line x1=\"12\" y1=\"2\" x2=\"12\" y2=\"12\" />",
  "music": "<path d=\"M9 18V5l12-2v13\" /> <circle cx=\"6\" cy=\"18\" r=\"3\" /> <circle cx=\"18\" cy=\"16\" r=\"3\" />",
  "list": "<line x1=\"8\" y1=\"6\" x2=\"21\" y2=\"6\" /> <line x1=\"8\" y1=\"12\" x2=\"21\" y2=\"12\" /> <line x1=\"8\" y1=\"18\" x2=\"21\" y2=\"18\" /> <line x1=\"3\" y1=\"6\" x2=\"3.01\" y2=\"6\" /> <line x1=\"3\" y1=\"12\" x2=\"3.01\" y2=\"12\" /> <line x1=\"3\" y1=\"18\" x2=\"3.01\" y2=\"18\" />",
  "calendar": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"18\" rx=\"2\" ry=\"2\" /> <line x1=\"16\" y1=\"2\" x2=\"16\" y2=\"6\" /> <line x1=\"8\" y1=\"2\" x2=\"8\" y2=\"6\" /> <line x1=\"3\" y1=\"10\" x2=\"21\" y2=\"10\" />",
  "headphones": "<path d=\"M3 18v-6a9 9 0 0 1 18 0v6\" /> <path d=\"M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z\" />",
  "volume-2": "<polygon points=\"11 5 6 9 2 9 2 15 6 15 11 19 11 5\" /> <path d=\"M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07\" />",
  "sliders": "<line x1=\"4\" y1=\"21\" x2=\"4\" y2=\"14\" /> <line x1=\"4\" y1=\"10\" x2=\"4\" y2=\"3\" /> <line x1=\"12\" y1=\"21\" x2=\"12\" y2=\"12\" /> <line x1=\"12\" y1=\"8\" x2=\"12\" y2=\"3\" /> <line x1=\"20\" y1=\"21\" x2=\"20\" y2=\"16\" /> <line x1=\"20\" y1=\"12\" x2=\"20\" y2=\"3\" /> <line x1=\"1\" y1=\"14\" x2=\"7\" y2=\"14\" /> <line x1=\"9\" y1=\"8\" x2=\"15\" y2=\"8\" /> <line x1=\"17\" y1=\"16\" x2=\"23\" y2=\"16\" />",
  "layers": "<polygon points=\"12 2 2 7 12 12 22 7 12 2\" /> <polyline points=\"2 17 12 22 22 17\" /> <polyline points=\"2 12 12 17 22 12\" />",
  "clock": "<circle cx=\"12\" cy=\"12\" r=\"10\" /> <polyline points=\"12 6 12 12 16 14\" />",
  "refresh-cw": "<polyline points=\"23 4 23 10 17 10\" /> <polyline points=\"1 20 1 14 7 14\" /> <path d=\"M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15\" />",
  "play": "<polygon points=\"5 3 19 12 5 21 5 3\" />",
  "square": "<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\" ry=\"2\" />",
  "skip-forward": "<polygon points=\"5 4 15 12 5 20 5 4\" /> <line x1=\"19\" y1=\"5\" x2=\"19\" y2=\"19\" />",
  "plus": "<line x1=\"12\" y1=\"5\" x2=\"12\" y2=\"19\" /> <line x1=\"5\" y1=\"12\" x2=\"19\" y2=\"12\" />",
  "upload": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /> <polyline points=\"17 8 12 3 7 8\" /> <line x1=\"12\" y1=\"3\" x2=\"12\" y2=\"15\" />",
  "edit-2": "<path d=\"M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z\" />",
  "trash-2": "<polyline points=\"3 6 5 6 21 6\" /> <path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\" /> <line x1=\"10\" y1=\"11\" x2=\"10\" y2=\"17\" /> <line x1=\"14\" y1=\"11\" x2=\"14\" y2=\"17\" />",
  "search": "<circle cx=\"11\" cy=\"11\" r=\"8\" /> <line x1=\"21\" y1=\"21\" x2=\"16.65\" y2=\"16.65\" />",
  "chevron-left": "<polyline points=\"15 18 9 12 15 6\" />",
  "chevron-right": "<polyline points=\"9 18 15 12 9 6\" />",
  "check": "<polyline points=\"20 6 9 17 4 12\" />",
  "x": "<line x1=\"18\" y1=\"6\" x2=\"6\" y2=\"18\" /> <line x1=\"6\" y1=\"6\" x2=\"18\" y2=\"18\" />",
  "mic": "<path d=\"M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z\" /> <path d=\"M19 10v2a7 7 0 0 1-14 0v-2\" /> <line x1=\"12\" y1=\"19\" x2=\"12\" y2=\"23\" /> <line x1=\"8\" y1=\"23\" x2=\"16\" y2=\"23\" />",
  "mic-off": "<line x1=\"1\" y1=\"1\" x2=\"23\" y2=\"23\" /> <path d=\"M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6\" /> <path d=\"M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23\" /> <line x1=\"12\" y1=\"19\" x2=\"12\" y2=\"23\" /> <line x1=\"8\" y1=\"23\" x2=\"16\" y2=\"23\" />",
  "minus": "<line x1=\"5\" y1=\"12\" x2=\"19\" y2=\"12\" />",
  "log-in": "<path d=\"M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4\" /> <polyline points=\"10 17 15 12 10 7\" /> <line x1=\"15\" y1=\"12\" x2=\"3\" y2=\"12\" />",
  "log-out": "<path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\" /> <polyline points=\"16 17 21 12 16 7\" /> <line x1=\"21\" y1=\"12\" x2=\"9\" y2=\"12\" />",
  "archive": "<polyline points=\"21 8 21 21 3 21 3 8\" /> <rect x=\"1\" y=\"3\" width=\"22\" height=\"5\" /> <line x1=\"10\" y1=\"12\" x2=\"14\" y2=\"12\" />",
  "arrow-up": "<line x1=\"12\" y1=\"19\" x2=\"12\" y2=\"5\" /> <polyline points=\"5 12 12 5 19 12\" />",
  "arrow-down": "<line x1=\"12\" y1=\"5\" x2=\"12\" y2=\"19\" /> <polyline points=\"19 12 12 19 5 12\" />",
  "activity": "<polyline points=\"22 12 18 12 15 21 9 3 6 12 2 12\" />",
  "shuffle": "<polyline points=\"16 3 21 3 21 8\" /> <line x1=\"4\" y1=\"20\" x2=\"21\" y2=\"3\" /> <polyline points=\"21 16 21 21 16 21\" /> <line x1=\"15\" y1=\"15\" x2=\"21\" y2=\"21\" /> <line x1=\"4\" y1=\"4\" x2=\"9\" y2=\"9\" />"
};
const cache=new Map();
export function icon(name){
  if(!Object.hasOwn(shapes,name))throw Error('Unknown icon: '+name);
  if(!cache.has(name)){
    const svg=new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+shapes[name]+'</svg>','image/svg+xml').documentElement;
    svg.setAttribute('class','ui-icon');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');cache.set(name,svg);
  }
  return document.importNode(cache.get(name),true);
}
const nav={presenter:'radio',overview:'grid',station:'power',library:'music',playlists:'list',schedule:'calendar',jingles:'headphones',campaigns:'volume-2',audio:'sliders',programming:'layers',history:'clock'};
const mappings=[[/^start (station|playout|local playout)$/i,'play'],[/^(stop|request stop|stop station|stop playout)$/i,'square'],[/^skip/i,'skip-forward'],[/^import/i,'upload'],[/^(new|add|create|queue)/i,'plus'],[/^(edit|change)/i,'edit-2'],[/^(delete|remove|discard)/i,'trash-2'],[/^search/i,'search'],[/^previous/i,'chevron-left'],[/^next/i,'chevron-right'],[/^(save|select|apply|confirm|validate)/i,'check'],[/^(close|cancel)/i,'x'],[/^enable microphone/i,'mic'],[/^mute microphone/i,'mic-off'],[/^(−|-|master −|fade −)/i,'minus'],[/^(\+|master \+|fade \+)/i,'plus'],[/^sign in/i,'log-in'],[/^sign out/i,'log-out'],[/^archive/i,'archive'],[/^(restore|refresh|discover)/i,'refresh-cw'],[/^up$/i,'arrow-up'],[/^down$/i,'arrow-down'],[/^view report/i,'activity']];
function decorate(el){
  if(el.dataset.iconApplied)return;
  const name=el.dataset.icon||nav[el.dataset.page]||(el.matches('button')?mappings.find(([re])=>re.test(el.textContent.trim()))?.[1]:null);
  if(!name)return;
  el.dataset.iconApplied='true';el.prepend(icon(name));
}
export function installIcons(){
  const selector='button,a[data-page],[data-icon]';
  const scan=el=>{if(el.nodeType!==1)return;if(el.matches(selector))decorate(el);for(const child of el.querySelectorAll(selector))decorate(child);};
  scan(document.body);
  const observer=new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)scan(n);});
  observer.observe(document.body,{subtree:true,childList:true});return ()=>observer.disconnect();
}
