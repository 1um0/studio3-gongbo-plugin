/**
 * 本机存档（浏览器 localStorage）：项目列表、关卡星级、最近打开的项目。
 * 读写都包在 try/catch 里：隐私模式或存储被禁时游戏照常能玩，只是不保存。
 */
const KEY = 'heatcore.game.v1';
const blank = () => ({ projects: {}, stars: {}, lastId: null });

function read() {
  try { return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return blank(); }
}
function write(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

export const store = {
  list() {
    return Object.values(read().projects).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  get(id) { return read().projects[id] || null; },
  save(project) {
    const d = read();
    d.projects[project.id] = project;
    d.lastId = project.id;
    return write(d);
  },
  remove(id) {
    const d = read();
    delete d.projects[id];
    if (d.lastId === id) d.lastId = null;
    write(d);
  },
  last() { const d = read(); return d.lastId ? d.projects[d.lastId] || null : null; },
  stars() { return read().stars; },
  setStars(missionId, n) {
    const d = read();
    d.stars[missionId] = Math.max(d.stars[missionId] || 0, n);
    write(d);
    return d.stars;
  },
};
