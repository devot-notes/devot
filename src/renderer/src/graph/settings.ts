import { UUID_V7 } from '../../../core/ids'
import { TAG_COLORS, type TagColor } from '../../../core/storage'
import { clamp } from '../../../core/clamp'
import {
  LOCAL_GRAPH_DEPTH,
  MAX_LOCAL_GRAPH_DEPTH,
  MIN_LOCAL_GRAPH_DEPTH,
  type GraphColorMode,
} from '../../../core/graph'
import { isRecord } from '../../../core/isRecord'
import { localStore } from '../localStore'

function groupColors(value: unknown): Record<string, TagColor> {
  const colors: Record<string, TagColor> = {}
  if (isRecord(value))
    for (const [id, raw] of Object.entries(value)) {
      const color = TAG_COLORS.find((item) => item === raw)
      if (color && UUID_V7.test(id)) colors[id] = color
    }
  return colors
}
export interface GlobalGraphSettings {
  groupColors: Record<string, TagColor>
  colorMode: GraphColorMode
  showSemantic: boolean
  showOrphans: boolean
  showTags: boolean
  showUnresolved: boolean
  showArrows: boolean
  controlsOpen: boolean
  workspaceOnly: boolean
  forces: {
    center: number
    repel: number
    link: number
    distance: number
  }
}

export interface LocalGraphSettings {
  depth: number
  incoming: boolean
  outgoing: boolean
  neighborLinks: boolean
  showSemantic: boolean
  showTags: boolean
  showArrows: boolean
  colorMode: GraphColorMode
}

export const DEFAULT_GLOBAL_SETTINGS: GlobalGraphSettings = {
  groupColors: {},
  colorMode: 'book',
  showSemantic: true,
  showOrphans: true,
  showTags: false,
  showUnresolved: false,
  showArrows: true,
  controlsOpen: true,
  workspaceOnly: true,
  forces: {
    center: 1,
    repel: 1,
    link: 1,
    distance: 64,
  },
}

export const DEFAULT_LOCAL_SETTINGS: LocalGraphSettings = {
  depth: LOCAL_GRAPH_DEPTH,
  incoming: true,
  outgoing: true,
  neighborLinks: true,
  showSemantic: true,
  showTags: false,
  showArrows: true,
  colorMode: 'book',
}

const GLOBAL_KEY = 'devot.graph.settings.global.v1'
const LOCAL_KEY = 'devot.graph.settings.local.v1'
const COLOR_MODES: readonly GraphColorMode[] = ['quiet', 'book', 'status', 'tag']

const asColorMode = (value: unknown, fallback: GraphColorMode): GraphColorMode =>
  typeof value === 'string' && (COLOR_MODES as readonly string[]).includes(value)
    ? (value as GraphColorMode)
    : fallback

const asBool = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback

const asNum = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback

export function loadGlobalGraphSettings(
  storage: Pick<Storage, 'getItem'> | undefined = localStore(),
): GlobalGraphSettings {
  try {
    const raw = storage?.getItem(GLOBAL_KEY)
    if (!raw) return { ...DEFAULT_GLOBAL_SETTINGS, forces: { ...DEFAULT_GLOBAL_SETTINGS.forces } }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed))
      return { ...DEFAULT_GLOBAL_SETTINGS, forces: { ...DEFAULT_GLOBAL_SETTINGS.forces } }
    const f = isRecord(parsed['forces']) ? parsed['forces'] : {}
    return {
      groupColors: groupColors(parsed['groupColors']),
      colorMode: asColorMode(parsed['colorMode'], DEFAULT_GLOBAL_SETTINGS.colorMode),
      showSemantic: asBool(parsed['showSemantic'], DEFAULT_GLOBAL_SETTINGS.showSemantic),
      showOrphans: asBool(parsed['showOrphans'], DEFAULT_GLOBAL_SETTINGS.showOrphans),
      showTags: asBool(parsed['showTags'], DEFAULT_GLOBAL_SETTINGS.showTags),
      showUnresolved: asBool(parsed['showUnresolved'], DEFAULT_GLOBAL_SETTINGS.showUnresolved),
      showArrows: asBool(parsed['showArrows'], DEFAULT_GLOBAL_SETTINGS.showArrows),
      controlsOpen: asBool(parsed['controlsOpen'], DEFAULT_GLOBAL_SETTINGS.controlsOpen),
      workspaceOnly: asBool(parsed['workspaceOnly'], DEFAULT_GLOBAL_SETTINGS.workspaceOnly),
      forces: {
        center: asNum(f['center'], DEFAULT_GLOBAL_SETTINGS.forces.center, 0.2, 2.5),
        repel: asNum(f['repel'], DEFAULT_GLOBAL_SETTINGS.forces.repel, 0.4, 2.5),
        link: asNum(f['link'], DEFAULT_GLOBAL_SETTINGS.forces.link, 0.4, 2.5),
        distance: asNum(f['distance'], DEFAULT_GLOBAL_SETTINGS.forces.distance, 32, 140),
      },
    }
  } catch {
    return { ...DEFAULT_GLOBAL_SETTINGS, forces: { ...DEFAULT_GLOBAL_SETTINGS.forces } }
  }
}

export function saveGlobalGraphSettings(
  settings: GlobalGraphSettings,
  storage: Pick<Storage, 'setItem'> | undefined = localStore(),
): void {
  try {
    storage?.setItem(GLOBAL_KEY, JSON.stringify(settings))
  } catch {
    console.warn('W_GRAPH_SETTINGS_SAVE_FAILED')
  }
}

export function loadLocalGraphSettings(
  storage: Pick<Storage, 'getItem'> | undefined = localStore(),
): LocalGraphSettings {
  try {
    const raw = storage?.getItem(LOCAL_KEY)
    if (!raw) return { ...DEFAULT_LOCAL_SETTINGS }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return { ...DEFAULT_LOCAL_SETTINGS }
    return {
      depth: Math.round(
        asNum(
          parsed['depth'],
          DEFAULT_LOCAL_SETTINGS.depth,
          MIN_LOCAL_GRAPH_DEPTH,
          MAX_LOCAL_GRAPH_DEPTH,
        ),
      ),
      incoming: asBool(parsed['incoming'], DEFAULT_LOCAL_SETTINGS.incoming),
      outgoing: asBool(parsed['outgoing'], DEFAULT_LOCAL_SETTINGS.outgoing),
      neighborLinks: asBool(parsed['neighborLinks'], DEFAULT_LOCAL_SETTINGS.neighborLinks),
      showSemantic: asBool(parsed['showSemantic'], DEFAULT_LOCAL_SETTINGS.showSemantic),
      showTags: asBool(parsed['showTags'], DEFAULT_LOCAL_SETTINGS.showTags),
      showArrows: asBool(parsed['showArrows'], DEFAULT_LOCAL_SETTINGS.showArrows),
      colorMode: asColorMode(parsed['colorMode'], DEFAULT_LOCAL_SETTINGS.colorMode),
    }
  } catch {
    return { ...DEFAULT_LOCAL_SETTINGS }
  }
}

export function saveLocalGraphSettings(
  settings: LocalGraphSettings,
  storage: Pick<Storage, 'setItem'> | undefined = localStore(),
): void {
  try {
    storage?.setItem(LOCAL_KEY, JSON.stringify(settings))
  } catch {
    console.warn('W_GRAPH_SETTINGS_SAVE_FAILED')
  }
}
