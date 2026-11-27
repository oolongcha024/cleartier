import { createPortal } from 'react-dom';
import { useLocation, useMatch } from 'react-router';
import { useUpdates } from '../src/features/updates/store';
import { scenariosForPage } from './scenarios/index.ts';
import './workbench.css';

export default function Workbench() {
  const { pathname } = useLocation();
  const onAboutPage = useMatch('/settings/about');
  const session = window.__CLEARTIER_DEV__;
  if (!session) return null;

  const scenes = scenariosForPage(pathname);
  const groups = [...new Set(scenes.map((scene) => scene.group))];
  const activeScene = session.scene === 'testing' ? 'default' : session.scene;
  const sceneOnPage = scenes.some((scene) => scene.id === activeScene);
  const navigate = (source: string, scene: string) => {
    const url = new URL(location.href);
    url.searchParams.set('dataSource', source);
    url.searchParams.set('scene', scene);
    location.assign(url.href);
  };

  return createPortal(
    <details className="dev-workbench">
      <summary>开发 · {session.source === 'mock' ? '模拟数据' : '真实数据'}</summary>
      <div className="dev-workbench-fields">
        <label>
          数据来源
          <select
            aria-label="数据来源"
            value={session.source}
            onChange={(event) => navigate(event.target.value, 'default')}
          >
            <option value="mock">模拟数据</option>
            <option value="native" disabled={!session.nativeAvailable}>
              真实 Tauri
            </option>
          </select>
        </label>
        <label>
          场景
          <select
            aria-label="调试场景"
            value={sceneOnPage ? activeScene : ''}
            disabled={session.source !== 'mock'}
            onChange={(event) => navigate('mock', event.target.value)}
          >
            {!sceneOnPage && (
              <option value="" disabled>
                当前场景来自其他页面
              </option>
            )}
            {groups.map((group) => (
              <optgroup key={group} label={group}>
                {scenes
                  .filter((scene) => scene.group === group)
                  .map((scene) => (
                    <option key={scene.id} value={scene.id}>
                      {scene.label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {onAboutPage && session.mock && (
          <DownloadProgress setDownloadProgress={session.mock.updates.setDownloadProgress} />
        )}
        <label>
          外观
          <select
            aria-label="调试外观"
            defaultValue={localStorage.getItem('cleartier.theme') ?? 'system'}
            onChange={(event) => {
              localStorage.setItem('cleartier.theme', event.target.value);
              location.reload();
            }}
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </label>
        <p>切换数据来源或场景将重新加载并重置模拟数据。</p>
      </div>
    </details>,
    document.body,
  );
}

function DownloadProgress({
  setDownloadProgress,
}: {
  setDownloadProgress: (percent: number) => void;
}) {
  const { snapshot } = useUpdates();
  if (snapshot?.phase !== 'downloading') return null;
  return (
    <label>
      下载进度
      <output>{snapshot.downloaded}%</output>
      <input
        type="range"
        min="0"
        max="100"
        aria-label="模拟下载进度"
        value={snapshot.downloaded}
        onInput={(event) => setDownloadProgress(Number(event.currentTarget.value))}
      />
    </label>
  );
}
