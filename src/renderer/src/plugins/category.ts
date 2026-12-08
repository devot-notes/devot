import type { PluginPermission } from '../../../core/plugins'

/** A package with other powers stays with plugins, even when it also contributes colors. */
export const isThemePlugin = (plugin: { permissions: readonly PluginPermission[] }): boolean =>
  plugin.permissions.length === 1 && plugin.permissions[0] === 'themes'
