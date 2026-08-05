import { useMemo, useState, useEffect } from 'react';
import { MessageService } from '../shared/message';
import type { Message, MessageResponse, UserProfile } from '../shared/types';

/** 浏览器内部页无法注入 content script，也不应检测表单 */
function isRestrictedTabUrl(url?: string): boolean {
  if (!url) return true;
  return (
    /^(chrome|edge|about|devtools|chrome-extension|moz-extension|view-source|opera|brave):/i.test(
      url
    ) ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://microsoftedge.microsoft.com/addons')
  );
}

function getInitial(name?: string): string {
  const text = (name || '').trim();
  if (!text) return 'J';
  return text.slice(0, 1).toUpperCase();
}

function App() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [filling, setFilling] = useState(false);
  const [startingAIRegion, setStartingAIRegion] = useState(false);
  const [openingSidePanel, setOpeningSidePanel] = useState(false);
  const [detectedFields, setDetectedFields] = useState(0);
  const [pageHint, setPageHint] = useState<string | null>(null);
  const [fillSummary, setFillSummary] = useState<{
    success: number;
    skipped: number;
    unmatched: number;
    emptyValue: number;
    error: number;
    actionable: number;
  } | null>(null);

  useEffect(() => {
    void loadProfile();
    void detectFields();
  }, []);

  const profileReady = useMemo(() => {
    if (!profile) return false;
    return Boolean(
      profile.personal?.name ||
        profile.personal?.phone ||
        profile.personal?.email ||
        (profile.education?.length ?? 0) > 0
    );
  }, [profile]);

  const pageStatus = useMemo(() => {
    if (pageHint && detectedFields === 0) {
      return { tone: 'warn' as const, label: '当前页暂不可填', detail: pageHint };
    }
    if (detectedFields > 0) {
      return {
        tone: 'ok' as const,
        label: `已识别 ${detectedFields} 个可填字段`,
        detail: '可直接一键填充，或用浮窗逐项写入',
      };
    }
    return {
      tone: 'idle' as const,
      label: '等待打开网申页面',
      detail: '请先进入招聘网站的申请表单',
    };
  }, [detectedFields, pageHint]);

  const loadProfile = async () => {
    try {
      const response = await MessageService.sendMessage<UserProfile>({
        type: 'GET_USER_PROFILE',
      });

      if (response.success && response.data) {
        setProfile(response.data);
      }
    } catch (error) {
      console.error('Failed to load profile:', error);
    } finally {
      setLoading(false);
    }
  };

  const getActiveTab = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  };

  const detectFields = async () => {
    try {
      const tab = await getActiveTab();
      if (!tab?.id) {
        setPageHint('未找到当前标签页');
        return;
      }

      if (isRestrictedTabUrl(tab.url)) {
        setDetectedFields(0);
        setPageHint('当前是浏览器内部页面，请打开招聘网站的网申表单后再使用填充功能');
        return;
      }

      const response = await sendMessageToActiveTab<{ count: number }>(tab.id, {
        type: 'DETECT_FIELDS',
      });

      if (response.success && response.data) {
        setDetectedFields(response.data.count);
        setPageHint(
          response.data.count > 0 ? null : '当前页面未检测到可填充的表单字段'
        );
      } else {
        setDetectedFields(0);
        setPageHint(response.error || '无法检测当前页面字段，请刷新网申页面后重试');
      }
    } catch (error) {
      setDetectedFields(0);
      setPageHint(
        error instanceof Error ? error.message : '检测字段失败，请刷新页面后重试'
      );
    }
  };

  const handleFillForm = async (mode: 'full' | 'incremental' = 'full') => {
    if (!profile) {
      alert('请先设置个人信息！');
      openOptions();
      return;
    }

    setFilling(true);

    try {
      const tab = await getActiveTab();
      if (!tab?.id) {
        throw new Error('没有可用的当前页面');
      }
      if (isRestrictedTabUrl(tab.url)) {
        throw new Error('请先打开招聘网站的网申表单页面，再使用一键填充');
      }

      const response = await sendMessageToActiveTab<{
        total: number;
        success: number;
        skipped: number;
        unmatched: number;
        emptyValue: number;
        error: number;
      } | null>(tab.id, {
        type: 'FILL_FORM',
        payload: { mode },
      });

      if (response.success) {
        const data = response.data;
        if (data) {
          const actionable = data.unmatched + data.emptyValue + data.error;
          setFillSummary({ ...data, actionable });
        }
        // 详细结果在页面右上角面板展示
      } else {
        alert('填充失败：' + (response.error || '未知错误'));
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : '填充表单时出错');
    } finally {
      setFilling(false);
    }
  };

  const handleScrollNextUnfilled = async () => {
    try {
      const tab = await getActiveTab();
      if (!tab?.id) throw new Error('没有可用的当前页面');
      const response = await sendMessageToActiveTab<{ label: string; status: string }>(tab.id, {
        type: 'SCROLL_NEXT_UNFILLED',
      });
      if (!response.success) {
        alert(response.error || '没有未填字段');
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : '定位失败');
    }
  };

  const openOptions = () => {
    try {
      chrome.runtime.openOptionsPage(() => {
        if (chrome.runtime.lastError) {
          void chrome.tabs.create({
            url: chrome.runtime.getURL('src/options/index.html'),
          });
        }
      });
    } catch {
      void chrome.tabs.create({
        url: chrome.runtime.getURL('src/options/index.html'),
      });
    }
  };

  const handleStartAIRegionFill = async () => {
    if (!profile) {
      alert('请先设置个人信息！');
      openOptions();
      return;
    }

    setStartingAIRegion(true);
    try {
      const tab = await getActiveTab();
      if (!tab?.id) throw new Error('没有可用的当前页面');
      if (isRestrictedTabUrl(tab.url)) {
        throw new Error('请先打开招聘网站的网申表单页面，再使用 AI 框选补填');
      }

      const response = await sendMessageToActiveTab(tab.id, {
        type: 'START_AI_REGION_FILL',
      });
      if (!response.success) {
        throw new Error(response.error || '无法启动 AI 框选补填');
      }

      // 不关闭弹窗逻辑交由页面侧：补填完成后可继续框选。
      // 扩展 action 弹窗在点击网页时会被浏览器自动收起，因此页面上会保留「继续框选」提示。
      setStartingAIRegion(false);
    } catch (error) {
      alert(error instanceof Error ? error.message : '启动 AI 框选补填失败');
      setStartingAIRegion(false);
    }
  };

  const handleOpenSidePanel = async () => {
    setOpeningSidePanel(true);
    try {
      // 扩展 action 弹窗一点网页/关闭就会销毁；不能在弹窗里开 Document PiP，
      // 否则小窗会跟着弹窗一起消失，看起来像「点了没反应」。
      await openSidePanelFallbackWindow();
      window.close();
    } catch (error) {
      alert(error instanceof Error ? error.message : '打开资料窗口失败');
      setOpeningSidePanel(false);
    }
  };

  const openSidePanelFallbackWindow = async () => {
    const currentWindow = await chrome.windows.getCurrent();
    const width = 420;
    const height = Math.max(640, Math.min(900, currentWindow.height || 800));
    const left =
      currentWindow.left !== undefined && currentWindow.width !== undefined
        ? currentWindow.left + Math.max(0, currentWindow.width - width)
        : undefined;
    const top = currentWindow.top;

    const created = await chrome.windows.create({
      url: chrome.runtime.getURL(
        `src/sidepanel/index.html?targetWindowId=${currentWindow.id ?? ''}&autoPin=1`
      ),
      type: 'popup',
      width,
      height,
      left,
      top,
      focused: true,
    });

    if (!created?.id) {
      throw new Error('浏览器未能创建信息浮窗窗口');
    }
  };

  const sendMessageToActiveTab = async <T,>(
    tabId: number,
    message: Message
  ): Promise<MessageResponse<T>> => {
    let response = await MessageService.sendMessageToTab<T>(tabId, message);

    if (
      !response.success &&
      /Receiving end does not exist|Could not establish connection/i.test(
        response.error || ''
      )
    ) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content.js'],
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (/Cannot access|chrome:\/\/|extension gallery/i.test(detail)) {
          return {
            success: false,
            error: '当前页面受浏览器保护，无法注入脚本。请打开普通招聘网站后再试。',
          };
        }
        return {
          success: false,
          error: `无法在当前页面注入脚本：${detail}`,
        };
      }

      await new Promise(resolve => setTimeout(resolve, 300));
      response = await MessageService.sendMessageToTab<T>(tabId, message);
    }

    return response;
  };

  if (loading) {
    return (
      <div className="popup-shell">
        <div className="popup-loading">
          <div className="popup-loading-dot" />
          <span>正在读取资料…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="popup-shell">
      <header className="popup-header">
        <img
          className="popup-brand-mark"
          src={chrome.runtime.getURL('icons/icon128.png')}
          alt=""
          aria-hidden="true"
        />
        <div className="popup-brand-copy">
          <h1>Job Submit</h1>
          <p>工作提交</p>
        </div>
      </header>

      <div className="popup-content">
        <div className={`page-status page-status-${pageStatus.tone}`}>
          <span className="page-status-dot" aria-hidden="true" />
          <div>
            <strong>{pageStatus.label}</strong>
            <p>{pageStatus.detail}</p>
          </div>
        </div>

        {profileReady && profile ? (
          <section className="profile-panel">
            <div className="profile-hero">
              <div className="profile-avatar" aria-hidden="true">
                {getInitial(profile.personal.name)}
              </div>
              <div className="profile-hero-text">
                <h2>{profile.personal.name || '未填写姓名'}</h2>
                <p>
                  {[profile.personal.phone, profile.personal.email]
                    .filter(Boolean)
                    .join(' · ') || '补充手机或邮箱，填充更完整'}
                </p>
              </div>
            </div>

            <div className="profile-meta">
              <div>
                <span>{profile.education.length}</span>
                <em>教育</em>
              </div>
              <div>
                <span>{profile.experience.length}</span>
                <em>经历</em>
              </div>
              <div>
                <span>{profile.projects.length}</span>
                <em>项目</em>
              </div>
              <div>
                <span>{detectedFields}</span>
                <em>本页字段</em>
              </div>
            </div>
          </section>
        ) : (
          <button type="button" className="popup-empty-state" onClick={openOptions}>
            <div className="empty-mark" aria-hidden="true">
              +
            </div>
            <p className="empty-title">点击完善个人资料</p>
            <p className="empty-subtitle">
              填写姓名、联系方式与教育经历后，即可一键自动填充网申表单
            </p>
          </button>
        )}

        <div className="popup-actions">
          {!profileReady ? (
            <button onClick={openOptions} className="button button-primary">
              设置个人信息
            </button>
          ) : (
            <button
              onClick={() => void handleFillForm('full')}
              disabled={filling || startingAIRegion}
              className="button button-primary"
            >
              {filling ? '填充中…' : '一键填充表单'}
            </button>
          )}

          {fillSummary && (
            <div className="page-status page-status-ok" style={{ marginTop: 0 }}>
              <span className="page-status-dot" aria-hidden="true" />
              <div>
                <strong>
                  成功 {fillSummary.success}
                  {fillSummary.skipped ? ` · 跳过 ${fillSummary.skipped}` : ''}
                  {fillSummary.unmatched ? ` · 未匹配 ${fillSummary.unmatched}` : ''}
                  {fillSummary.emptyValue ? ` · 无资料 ${fillSummary.emptyValue}` : ''}
                  {fillSummary.error ? ` · 失败 ${fillSummary.error}` : ''}
                </strong>
                <p>页面已按绿/黄/红标注；可「补充填写」或定位下一处未填</p>
              </div>
            </div>
          )}

          <div className="popup-action-row">
            <button
              onClick={handleOpenSidePanel}
              disabled={openingSidePanel}
              className="button button-secondary"
            >
              {openingSidePanel ? '打开中…' : '信息浮窗'}
            </button>
            <button
              onClick={handleStartAIRegionFill}
              disabled={!profileReady || filling || startingAIRegion}
              className="button button-secondary"
            >
              {startingAIRegion ? '启动中…' : 'AI 框选'}
            </button>
          </div>

          {profileReady && fillSummary && fillSummary.actionable > 0 && (
            <div className="popup-action-row">
              <button
                onClick={() => void handleFillForm('incremental')}
                disabled={filling || startingAIRegion}
                className="button button-secondary"
              >
                补充填写
              </button>
              <button
                onClick={() => void handleScrollNextUnfilled()}
                disabled={filling}
                className="button button-secondary"
              >
                下一处未填
              </button>
            </div>
          )}

          {profileReady && (
            <button onClick={openOptions} className="button button-settings">
              编辑个人信息
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
