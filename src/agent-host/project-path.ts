/** A path inside the project, relative to it (`src\app.ts`); any other path or text comes back unchanged. */
export function relativeToProject(path: string, cwd: string): string {
  const project = cwd.replace(/[\\/]+$/, '').replaceAll('/', '\\').toLowerCase() + '\\'
  return path.replaceAll('/', '\\').toLowerCase().startsWith(project) ? path.slice(project.length) : path
}
