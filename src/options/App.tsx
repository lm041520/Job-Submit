import React, { useState, useEffect } from 'react';
import { MessageService } from '../shared/message';
import type { ParsedResumeData, UserProfile, PersonalInfo, CustomInformation } from '../shared/types';
import type { ProfileSupplementPreviewItem } from '../shared/profileMerge';
import { parseResume } from '../parsers';
import { AISettings } from './AISettings';
import { DateSelect } from './DateSelect';
import { EducationSection } from './EducationSection';
import { ExperienceSection } from './ExperienceSection';
import { ExtraProfileSection } from './ExtraProfileSection';
import { DataSyncSettings } from './DataSyncSettings';

interface SupplementPreviewState {
  parsed: ParsedResumeData;
  previewItems: ProfileSupplementPreviewItem[];
  message: string;
}

/** MIME 类型到扩展名的兜底映射，用于文件名缺少扩展名的情况 */
const MIME_TO_EXT: Record<string, string> = {
  'application/json': 'json',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/msword': 'doc',
  'text/markdown': 'md',
  'text/plain': 'txt',
};

/**
 * 解析上传文件的类型。优先取文件名扩展名；
 * 文件名无扩展名（或含多个点导致误判）时回退到 MIME 类型。
 */
function resolveFileType(file: File): string {
  const name = file.name.trim();
  const dotIndex = name.lastIndexOf('.');
  const ext = dotIndex > 0 ? name.slice(dotIndex + 1).toLowerCase() : '';

  const known = ['pdf', 'doc', 'docx', 'md', 'markdown', 'txt', 'json'];
  if (known.includes(ext)) return ext;

  return MIME_TO_EXT[file.type] || ext;
}

function resizeAutoGrowTextarea(element: HTMLTextAreaElement): void {
  const singleLineHeight = 39;
  element.style.height = 'auto';
  element.style.height = `${Math.max(singleLineHeight, element.scrollHeight)}px`;
}

type ResumeParseStage =
  | 'idle'
  | 'reading'
  | 'extracting'
  | 'structuring'
  | 'done'
  | 'error';

const RESUME_PARSE_STEPS: Array<{ stage: ResumeParseStage; percent: number; message: string }> = [
  { stage: 'reading', percent: 15, message: '正在读取文件…' },
  { stage: 'extracting', percent: 45, message: '正在提取简历正文…' },
  { stage: 'structuring', percent: 75, message: '正在解析并更新个人信息…' },
  { stage: 'done', percent: 100, message: '解析完成' },
];

/** AI 解析卡住多久后显示「较慢」提示 */
const AI_PARSE_SLOW_HINT_MS = 8000;
const AI_PARSE_VERY_SLOW_HINT_MS = 25000;

function App() {
  const [profile, setProfile] = useState<UserProfile>({
    personal: {} as PersonalInfo,
    education: [],
    experience: [],
    projects: [],
    awards: [],
    languages: [],
    socialAccounts: [],
    customInformation: [],
    skills: [],
    certifications: [],
    noWorkExperience: true,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removingResume, setRemovingResume] = useState(false);
  const [supplementText, setSupplementText] = useState('');
  const [supplementBusy, setSupplementBusy] = useState(false);
  const [supplementApplying, setSupplementApplying] = useState(false);
  const [supplementPreview, setSupplementPreview] = useState<SupplementPreviewState | null>(null);
  const [activeTab, setActiveTab] = useState('personal');
  const [dataRevision, setDataRevision] = useState(0);
  const [saveNotice, setSaveNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [parseProgress, setParseProgress] = useState<{
    stage: ResumeParseStage;
    percent: number;
    message: string;
  }>({ stage: 'idle', percent: 0, message: '' });
  const [parseSlowHint, setParseSlowHint] = useState<'slow' | 'very-slow' | null>(null);
  const [supplementSlowHint, setSupplementSlowHint] = useState(false);

  const isParsingResume = ['reading', 'extracting', 'structuring'].includes(
    parseProgress.stage
  );

  const setParseStage = (stage: ResumeParseStage, messageOverride?: string) => {
    setParseProgress(prev => {
      const step = RESUME_PARSE_STEPS.find(item => item.stage === stage);
      return {
        stage,
        percent:
          step?.percent ??
          (stage === 'error' ? prev.percent : stage === 'idle' ? 0 : prev.percent),
        message: messageOverride || step?.message || '',
      };
    });
  };

  useEffect(() => {
    if (!saveNotice) return;
    const timer = window.setTimeout(
      () => setSaveNotice(null),
      saveNotice.type === 'error' ? 6000 : 2400
    );
    return () => window.clearTimeout(timer);
  }, [saveNotice]);

  useEffect(() => {
    if (parseProgress.stage !== 'done' && parseProgress.stage !== 'error') return;
    const timer = window.setTimeout(() => {
      setParseProgress({ stage: 'idle', percent: 0, message: '' });
      setParseSlowHint(null);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [parseProgress.stage]);

  useEffect(() => {
    if (parseProgress.stage !== 'structuring') {
      setParseSlowHint(null);
      return;
    }

    setParseSlowHint(null);
    const slowTimer = window.setTimeout(() => {
      setParseSlowHint('slow');
    }, AI_PARSE_SLOW_HINT_MS);
    const verySlowTimer = window.setTimeout(() => {
      setParseSlowHint('very-slow');
    }, AI_PARSE_VERY_SLOW_HINT_MS);

    return () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(verySlowTimer);
    };
  }, [parseProgress.stage]);

  useEffect(() => {
    if (!supplementBusy) {
      setSupplementSlowHint(false);
      return;
    }

    setSupplementSlowHint(false);
    const timer = window.setTimeout(() => {
      setSupplementSlowHint(true);
    }, AI_PARSE_SLOW_HINT_MS);

    return () => window.clearTimeout(timer);
  }, [supplementBusy]);

  useEffect(() => {
    void loadProfile();
    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName === 'local' && changes.userProfile) {
        void loadProfile();
        setDataRevision(revision => revision + 1);
      }
    };
    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => chrome.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  const loadProfile = async () => {
    try {
      const response = await MessageService.sendMessage<UserProfile>({
        type: 'GET_USER_PROFILE'
      });

      if (response.success && response.data) {
        setProfile(response.data);
      } else if (response.success) {
        setProfile({
          personal: {} as PersonalInfo,
          education: [],
          experience: [],
          projects: [],
          awards: [],
          languages: [],
          socialAccounts: [],
          customInformation: [],
          skills: [],
          certifications: [],
          noWorkExperience: true,
        });
      }
    } catch (error) {
      console.error('Failed to load profile:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleExternalDataChange = () => {
    void loadProfile();
    setDataRevision(revision => revision + 1);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const response = await MessageService.sendMessage({
        type: 'SAVE_USER_PROFILE',
        payload: profile
      });

      if (response.success) {
        setSaveNotice({ type: 'success', text: '保存成功' });
      } else {
        setSaveNotice({
          type: 'error',
          text: `保存失败：${response.error || '未知错误'}`,
        });
      }
    } catch (error) {
      console.error('Save error:', error);
      setSaveNotice({ type: 'error', text: '保存时出错，请稍后重试' });
    } finally {
      setSaving(false);
    }
  };

  const handlePersonalChange = (field: keyof PersonalInfo, value: string) => {
    setProfile({
      ...profile,
      personal: {
        ...profile.personal,
        [field]: value
      }
    });
  };

  const addCustomInformation = () => {
    const item: CustomInformation = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: '',
      content: '',
    };
    setProfile({
      ...profile,
      customInformation: [...(profile.customInformation || []), item],
    });
  };

  const updateCustomInformation = (
    id: string,
    field: 'name' | 'content',
    value: string
  ) => {
    setProfile({
      ...profile,
      customInformation: (profile.customInformation || []).map(item =>
        item.id === id ? { ...item, [field]: value } : item
      ),
    });
  };

  const removeCustomInformation = (id: string) => {
    setProfile({
      ...profile,
      customInformation: (profile.customInformation || []).filter(item => item.id !== id),
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || isParsingResume) return;

    const reader = new FileReader();
    setParseStage('reading');

    reader.onerror = () => {
      setParseStage('error', '读取文件失败，请重试');
      e.target.value = '';
    };

    reader.onload = async (event) => {
      const base64Data = event.target?.result as string;
      const fileType = resolveFileType(file);

      try {
        setParseStage('extracting');
        // 在设置页（有 window/DOM）抽取正文；PDF.js 无法在 Service Worker 中运行
        const rawText = await parseResume(base64Data, fileType);

        setParseStage(
          'structuring',
          '正在用 AI 解析个人信息（通常需要几十秒，请稍候）…'
        );
        const response = await MessageService.sendMessage({
          type: 'PARSE_RESUME',
          payload: {
            file: base64Data,
            fileType,
            fileName: file.name,
            rawText,
          }
        });

        if (response.success && response.data) {
          const result = response.data as {
            parseMethod?: 'json' | 'llm' | 'regex';
            usedAI?: boolean;
            llmError?: string;
            aiConfigured?: boolean;
            rawText?: string;
          };

          if (result.parseMethod === 'llm') {
            setParseStage('done', 'AI 解析完成，已更新资料');
            setSaveNotice({
              type: 'success',
              text: '已使用 AI 解析简历，请核对基本信息/教育/经历后保存',
            });
          } else if (result.llmError) {
            setParseStage(
              'done',
              'AI 解析失败，已用本地规则提取基础字段'
            );
            setSaveNotice({
              type: 'error',
              text: `AI 未生效：${result.llmError}。当前仅提取到手机/邮箱等基础字段，请检查 AI 设置后重新上传`,
            });
          } else if (!result.aiConfigured) {
            setParseStage('done', '未检测到已保存的 AI Key，仅做了本地规则提取');
            setSaveNotice({
              type: 'error',
              text: '未使用 AI：请到「AI 设置」填写 Key 并点击保存，再重新上传简历',
            });
          } else {
            setParseStage('done', '已用本地规则提取基础字段');
            setSaveNotice({
              type: 'success',
              text: '简历已解析（本地规则）。字段较少时请确认 AI 已保存并重新上传',
            });
          }

          if (result.rawText && result.rawText.trim().length < 40) {
            setSaveNotice({
              type: 'error',
              text: '简历正文几乎为空，可能是扫描件 PDF。请换可复制文字的 PDF/DOCX，或检查 AI 是否已保存后重试',
            });
          }

          await loadProfile();
          setDataRevision(revision => revision + 1);
        } else {
          setParseStage('error', response.error || '未知错误');
        }
      } catch (error) {
        console.error('Upload error:', error);
        setParseStage(
          'error',
          error instanceof Error ? error.message : '上传简历时出错'
        );
      } finally {
        e.target.value = '';
      }
    };

    reader.readAsDataURL(file);
  };

  const handleRemoveResumeFile = async () => {
    if (!profile.resume || removingResume || isParsingResume) return;
    if (!window.confirm('仅删除已上传的简历文件，不会清除已填写的个人信息。确定删除？')) {
      return;
    }

    setRemovingResume(true);
    try {
      const response = await MessageService.sendMessage({
        type: 'CLEAR_RESUME_FILE',
      });
      if (response.success) {
        setProfile(prev => {
          const next = { ...prev };
          delete next.resume;
          return next;
        });
        setSaveNotice({ type: 'success', text: '已删除简历文件，个人资料仍保留' });
        setDataRevision(revision => revision + 1);
      } else {
        setSaveNotice({
          type: 'error',
          text: `删除失败：${response.error || '未知错误'}`,
        });
      }
    } catch (error) {
      console.error('Remove resume error:', error);
      setSaveNotice({ type: 'error', text: '删除简历文件时出错' });
    } finally {
      setRemovingResume(false);
    }
  };

  const handleSupplementFromText = async () => {
    if (supplementBusy || supplementApplying || isParsingResume) return;
    const text = supplementText.trim();
    if (!text) {
      setSaveNotice({ type: 'error', text: '请先粘贴要补充的文本' });
      return;
    }

    setSupplementBusy(true);
    setSupplementPreview(null);
    try {
      const response = await MessageService.sendMessage<{
        parsed: ParsedResumeData;
        previewItems: ProfileSupplementPreviewItem[];
        message: string;
      }>({
        type: 'PREVIEW_PROFILE_SUPPLEMENT_FROM_TEXT',
        payload: { text },
      });
      if (response.success && response.data) {
        const items = response.data.previewItems || [];
        setSupplementPreview({
          parsed: response.data.parsed,
          previewItems: items,
          message: response.data.message || '',
        });
        if (items.length === 0) {
          setSaveNotice({
            type: 'success',
            text: response.data.message || '未发现可补充的新内容',
          });
        } else {
          setSaveNotice({
            type: 'success',
            text: `识别到 ${items.length} 项可补充信息，请确认后填充`,
          });
        }
      } else {
        setSaveNotice({
          type: 'error',
          text: response.error || '文本识别失败',
        });
      }
    } catch (error) {
      console.error('Supplement preview error:', error);
      setSaveNotice({
        type: 'error',
        text: error instanceof Error ? error.message : '文本识别时出错',
      });
    } finally {
      setSupplementBusy(false);
    }
  };

  const handleApplySupplement = async () => {
    if (!supplementPreview || supplementBusy || supplementApplying || isParsingResume) return;

    setSupplementApplying(true);
    try {
      const response = await MessageService.sendMessage<{ message: string }>({
        type: 'APPLY_PROFILE_SUPPLEMENT',
        payload: { parsed: supplementPreview.parsed },
      });
      if (response.success) {
        setSaveNotice({
          type: 'success',
          text: response.data?.message || '已确认填充补充信息',
        });
        setSupplementPreview(null);
        setSupplementText('');
        await loadProfile();
        setDataRevision(revision => revision + 1);
      } else {
        setSaveNotice({
          type: 'error',
          text: response.error || '确认填充失败',
        });
      }
    } catch (error) {
      console.error('Supplement apply error:', error);
      setSaveNotice({
        type: 'error',
        text: error instanceof Error ? error.message : '确认填充时出错',
      });
    } finally {
      setSupplementApplying(false);
    }
  };

  const handleDiscardSupplementPreview = () => {
    setSupplementPreview(null);
  };

  if (loading) {
    return <div className="options-loading">加载中...</div>;
  }

  return (
    <div className="options-shell">
      {saveNotice && (
        <div
          className={`save-toast ${saveNotice.type}`}
          role="status"
          aria-live="polite"
        >
          {saveNotice.text}
        </div>
      )}
      <header className="options-header">
        <div className="options-header-inner">
          <img
            className="options-brand-mark"
            src={chrome.runtime.getURL('icons/icon128.png')}
            alt=""
            aria-hidden="true"
          />
          <div>
            <p className="options-brand-eyebrow">Job Submit · 工作提交</p>
            <h1>个人信息设置</h1>
            <p>集中维护网申资料，保存后即可在表单中快速调用。</p>
          </div>
        </div>
      </header>

      <div className="options-content">
        <nav className="options-tabs" aria-label="设置分类">
          <button
            onClick={() => setActiveTab('personal')}
            className={activeTab === 'personal' ? 'options-tab active' : 'options-tab'}
          >
            基本信息
          </button>
          <button
            onClick={() => setActiveTab('education')}
            className={activeTab === 'education' ? 'options-tab active' : 'options-tab'}
          >
            教育经历
          </button>
          <button
            onClick={() => setActiveTab('experience')}
            className={activeTab === 'experience' ? 'options-tab active' : 'options-tab'}
          >
            实习与项目
          </button>
          <button
            onClick={() => setActiveTab('extras')}
            className={activeTab === 'extras' ? 'options-tab active' : 'options-tab'}
          >
            获奖与语言
          </button>
          <button
            onClick={() => setActiveTab('custom')}
            className={activeTab === 'custom' ? 'options-tab active' : 'options-tab'}
          >
            添加自定义信息
          </button>
          <button
            onClick={() => setActiveTab('resume')}
            className={activeTab === 'resume' ? 'options-tab active' : 'options-tab'}
          >
            简历上传
          </button>
          <button
            onClick={() => setActiveTab('ai')}
            className={activeTab === 'ai' ? 'options-tab active' : 'options-tab'}
          >
            AI设置
          </button>
          <button
            onClick={() => setActiveTab('data-sync')}
            className={activeTab === 'data-sync' ? 'options-tab active' : 'options-tab'}
          >
            数据备份
          </button>
        </nav>

        <div className="options-panel">
          {activeTab === 'personal' && (
            <div className="options-form">
              <h2 className="section-title">个人基本信息</h2>

              <div style={styles.formGroup}>
                <label style={styles.label}>姓名 *</label>
                <input
                  type="text"
                  value={profile.personal.name || ''}
                  onChange={(e) => handlePersonalChange('name', e.target.value)}
                  style={styles.input}
                  placeholder="请输入姓名"
                />
              </div>

              <div style={styles.formRow}>
                <div style={styles.formGroup}>
                  <label style={styles.label}>性别</label>
                  <select
                    value={profile.personal.gender || ''}
                    onChange={(e) => handlePersonalChange('gender', e.target.value)}
                    style={styles.input}
                  >
                    <option value="">请选择</option>
                    <option value="男">男</option>
                    <option value="女">女</option>
                  </select>
                </div>

                <div style={styles.formGroup}>
                  <label style={styles.label}>出生日期</label>
                  <DateSelect
                    value={profile.personal.birthDate || ''}
                    onChange={value => handlePersonalChange('birthDate', value)}
                    precision="day"
                    yearStart={1970}
                    yearEnd={new Date().getFullYear()}
                  />
                </div>
              </div>

              <div style={styles.formRow}>
                <div style={styles.formGroup}>
                  <label style={styles.label}>政治面貌</label>
                  <select
                    value={profile.personal.politicalStatus || ''}
                    onChange={(e) => handlePersonalChange('politicalStatus', e.target.value)}
                    style={styles.input}
                  >
                    <option value="">请选择</option>
                    <option value="中共党员">中共党员</option>
                    <option value="中共预备党员">中共预备党员</option>
                    <option value="共青团员">共青团员</option>
                    <option value="群众">群众</option>
                    <option value="民主党派">民主党派</option>
                  </select>
                </div>

                <div style={styles.formGroup}>
                  <label style={styles.label}>民族</label>
                  <input
                    type="text"
                    value={profile.personal.ethnicity || ''}
                    onChange={(e) => handlePersonalChange('ethnicity', e.target.value)}
                    style={styles.input}
                    placeholder="如 汉族"
                  />
                </div>
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>手机号 *</label>
                <input
                  type="tel"
                  value={profile.personal.phone || ''}
                  onChange={(e) => handlePersonalChange('phone', e.target.value)}
                  style={styles.input}
                  placeholder="请输入手机号"
                />
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>邮箱 *</label>
                <input
                  type="email"
                  value={profile.personal.email || ''}
                  onChange={(e) => handlePersonalChange('email', e.target.value)}
                  style={styles.input}
                  placeholder="请输入邮箱"
                />
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>微信号</label>
                <input
                  type="text"
                  value={profile.personal.wechat || ''}
                  onChange={(e) => handlePersonalChange('wechat', e.target.value)}
                  style={styles.input}
                  placeholder="请输入微信号"
                />
              </div>

              <div style={styles.formRow}>
                <div style={styles.formGroup}>
                  <label style={styles.label}>籍贯</label>
                  <input
                    type="text"
                    value={profile.personal.hometown || ''}
                    onChange={(e) => handlePersonalChange('hometown', e.target.value)}
                    style={styles.input}
                    placeholder="如 河北省石家庄市"
                  />
                </div>

                <div style={styles.formGroup}>
                  <label style={styles.label}>现居地 / 所在地</label>
                  <input
                    type="text"
                    value={profile.personal.currentAddress || ''}
                    onChange={(e) => handlePersonalChange('currentAddress', e.target.value)}
                    style={styles.input}
                    placeholder="如 杭州市"
                  />
                </div>
              </div>

              <div style={styles.formRow}>
                <div style={styles.formGroup}>
                  <label style={styles.label}>工作年限</label>
                  <input
                    type="text"
                    value={profile.personal.workYears || ''}
                    onChange={(e) => handlePersonalChange('workYears', e.target.value)}
                    style={styles.input}
                    placeholder="如 应届 / 1 / 3"
                  />
                </div>
                <div style={styles.formGroup}>
                  <label style={styles.label}>期望工作地点</label>
                  <input
                    type="text"
                    value={profile.personal.expectedLocation || ''}
                    onChange={(e) => handlePersonalChange('expectedLocation', e.target.value)}
                    style={styles.input}
                    placeholder="如 中国大陆 / 杭州"
                  />
                </div>
                <div style={styles.formGroup}>
                  <label style={styles.label}>预计入职时间</label>
                  <DateSelect
                    value={profile.personal.availableDate || ''}
                    onChange={value => handlePersonalChange('availableDate', value)}
                    precision="day"
                    allowPresent
                    presentLabel="随时"
                  />
                </div>
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>身份证号</label>
                <input
                  type="text"
                  value={profile.personal.idCard || ''}
                  onChange={(e) => handlePersonalChange('idCard', e.target.value)}
                  style={styles.input}
                  placeholder="部分网申需要，可留空"
                  autoComplete="off"
                />
              </div>

              <div style={styles.formGroup}>
                <label style={styles.label}>自我评价</label>
                <textarea
                  value={profile.personal.selfEvaluation || ''}
                  onChange={(e) => {
                    resizeAutoGrowTextarea(e.currentTarget);
                    handlePersonalChange('selfEvaluation', e.target.value);
                  }}
                  ref={(element) => {
                    if (element) resizeAutoGrowTextarea(element);
                  }}
                  style={{ ...styles.input, ...styles.autoGrowTextarea }}
                  placeholder="简要描述个人优势、能力特点和职业倾向，可用于网申自我评价字段"
                  rows={1}
                />
              </div>

              <div className="info-note">
                提示：带 * 的为必填项。你也可以通过上传简历来快速填充这些信息。
                身份证号仅保存在本地浏览器中，不会上传到任何服务器。
              </div>
            </div>
          )}

          {activeTab === 'education' && (
            <div className="options-form">
              <EducationSection
                items={profile.education || []}
                onChange={education => setProfile({ ...profile, education })}
              />
            </div>
          )}

          {activeTab === 'experience' && (
            <div className="options-form">
              <ExperienceSection
                experience={profile.experience || []}
                projects={profile.projects || []}
                skills={profile.skills || []}
                noWorkExperience={profile.noWorkExperience ?? true}
                onChangeExperience={experience => setProfile({ ...profile, experience })}
                onChangeProjects={projects => setProfile({ ...profile, projects })}
                onChangeSkills={skills => setProfile({ ...profile, skills })}
                onChangeNoWorkExperience={noWorkExperience =>
                  setProfile({ ...profile, noWorkExperience })
                }
              />
            </div>
          )}

          {activeTab === 'extras' && (
            <div className="options-form">
              <ExtraProfileSection
                awards={profile.awards || []}
                languages={profile.languages || []}
                socialAccounts={profile.socialAccounts || []}
                certifications={profile.certifications || []}
                onChangeAwards={awards => setProfile({ ...profile, awards })}
                onChangeLanguages={languages => setProfile({ ...profile, languages })}
                onChangeSocialAccounts={socialAccounts =>
                  setProfile({ ...profile, socialAccounts })
                }
                onChangeCertifications={certifications =>
                  setProfile({ ...profile, certifications })
                }
              />
            </div>
          )}

          {activeTab === 'custom' && (
            <div className="options-form">
              <div className="custom-information-header">
                <div>
                  <h2 className="section-title">自定义信息</h2>
                  <p className="custom-information-description">
                    添加网申中经常使用、但不属于现有分类的信息。
                  </p>
                </div>
                <button type="button" className="btn btn-secondary" onClick={addCustomInformation}>
                  添加
                </button>
              </div>

              {(profile.customInformation || []).length === 0 ? (
                <div className="custom-information-empty">
                  <p>暂无自定义信息</p>
                  <span>点击“添加”创建信息名称和信息内容。</span>
                </div>
              ) : (
                <div className="custom-information-list">
                  {(profile.customInformation || []).map((item, index) => (
                    <section className="custom-information-item" key={item.id}>
                      <div className="custom-information-item-header">
                        <h3>自定义信息 {index + 1}</h3>
                        <button
                          type="button"
                          className="custom-information-remove"
                          onClick={() => removeCustomInformation(item.id)}
                          aria-label={`删除自定义信息 ${index + 1}`}
                        >
                          删除
                        </button>
                      </div>
                      <div className="custom-information-fields">
                        <label>
                          <span>信息名称</span>
                          <input
                            type="text"
                            value={item.name}
                            onChange={event =>
                              updateCustomInformation(item.id, 'name', event.target.value)
                            }
                            placeholder="例如：期望薪资"
                          />
                        </label>
                        <label>
                          <span>信息内容</span>
                          <textarea
                            value={item.content}
                            onChange={event =>
                              updateCustomInformation(item.id, 'content', event.target.value)
                            }
                            placeholder="请输入需要快速填写或复制的内容"
                            rows={3}
                          />
                        </label>
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'resume' && (
            <div className="options-form">
              <h2 className="section-title">上传简历</h2>

              <div className="upload-container">
                <div className={`upload-area${isParsingResume ? ' is-busy' : ''}`}>
                  <svg
                    width="48"
                    height="48"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                    <polyline points="17 8 12 3 7 8"></polyline>
                    <line x1="12" y1="3" x2="12" y2="15"></line>
                  </svg>
                  <p className="upload-title">
                    {isParsingResume ? '正在处理简历…' : '点击或拖拽文件到此处上传'}
                  </p>
                  <p className="upload-hint">支持 PDF、DOCX、MD、TXT、JSON 格式</p>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.md,.txt,.json"
                    onChange={handleFileUpload}
                    className="file-input"
                    disabled={isParsingResume}
                  />
                </div>

                {parseProgress.stage !== 'idle' && (
                  <div
                    className={`resume-parse-progress status-${parseProgress.stage}`}
                    role="status"
                    aria-live="polite"
                  >
                    <div className="resume-parse-progress-meta">
                      <span>{parseProgress.message}</span>
                      <span>{parseProgress.percent}%</span>
                    </div>
                    <div className="resume-parse-progress-track">
                      <div
                        className="resume-parse-progress-bar"
                        style={{ width: `${parseProgress.percent}%` }}
                      />
                    </div>
                    {parseProgress.stage === 'error' && (
                      <p className="resume-parse-progress-error">
                        解析失败：{parseProgress.message}
                      </p>
                    )}
                    {parseProgress.stage === 'structuring' && parseSlowHint && (
                      <p className="resume-parse-progress-hint" role="status">
                        {parseSlowHint === 'very-slow'
                          ? 'AI 响应较慢，可能是网络或模型繁忙。请保持本页打开，一般还会再等一会儿；也可到「AI 设置」换更快的模型后重试。'
                          : 'AI 解析通常比本地规则慢，请耐心等待，不要关闭或刷新此页面。'}
                      </p>
                    )}
                  </div>
                )}

                {profile.resume && (
                  <div className="resume-info">
                    <h3>已上传的简历</h3>
                    <div className="resume-item">
                      <svg
                        width="24"
                        height="24"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                        <polyline points="14 2 14 8 20 8"></polyline>
                      </svg>
                      <div className="resume-item-main">
                        <span className="resume-file-name">{profile.resume.fileName}</span>
                        {profile.resume.uploadDate && (
                          <span className="resume-file-meta">
                            上传于{' '}
                            {new Date(profile.resume.uploadDate).toLocaleString('zh-CN')}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="resume-remove-btn"
                        onClick={() => void handleRemoveResumeFile()}
                        disabled={removingResume || isParsingResume}
                      >
                        {removingResume ? '删除中…' : '删除文件'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="info-note">
                  上传新简历会解析并更新基本信息、教育、实习与项目等字段；点「删除文件」只移除简历原件，不清除已填写资料。
                </div>

                <div className="text-supplement">
                  <h3>粘贴文本补充信息</h3>
                  <p>
                    把旧简历/网申页里复制的文字贴到下方（可只含获奖、语言等片段）。先点「AI 识别」查看识别结果，确认后再写入；
                    <strong>只填充当前为空的字段</strong>，已有内容不会被覆盖；列表类信息按名称去重后追加。
                  </p>
                  <textarea
                    className="text-supplement-input"
                    value={supplementText}
                    onChange={event => {
                      setSupplementText(event.target.value);
                      if (supplementPreview) setSupplementPreview(null);
                    }}
                    placeholder={'示例：\n获奖：第二十一届中国研究生数学建模竞赛国家三等奖（2024）\n语言：英语 CET-6'}
                    rows={8}
                    disabled={supplementBusy || supplementApplying || isParsingResume}
                  />
                  <div className="text-supplement-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void handleSupplementFromText()}
                      disabled={
                        supplementBusy ||
                        supplementApplying ||
                        isParsingResume ||
                        !supplementText.trim()
                      }
                    >
                      {supplementBusy ? 'AI 识别中…' : 'AI 识别'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        setSupplementText('');
                        setSupplementPreview(null);
                      }}
                      disabled={supplementBusy || supplementApplying || !supplementText}
                    >
                      清空
                    </button>
                  </div>
                  {supplementBusy && supplementSlowHint && (
                    <p className="resume-parse-progress-hint text-supplement-slow-hint" role="status">
                      AI 识别可能需要几十秒，请稍候，不要关闭本页。
                    </p>
                  )}

                  {supplementPreview && (
                    <div className="text-supplement-preview">
                      <div className="text-supplement-preview-header">
                        <h4>识别结果预览</h4>
                        <span>{supplementPreview.message}</span>
                      </div>
                      {supplementPreview.previewItems.length === 0 ? (
                        <p className="text-supplement-preview-empty">
                          没有可写入的新内容（可能与现有资料重复，或文本中无可解析信息）。
                        </p>
                      ) : (
                        <ul className="text-supplement-preview-list">
                          {supplementPreview.previewItems.map((item, index) => (
                            <li key={`${item.category}-${item.title}-${index}`}>
                              <span className="text-supplement-preview-category">{item.category}</span>
                              <div className="text-supplement-preview-body">
                                <strong>{item.title}</strong>
                                {item.detail ? <span>{item.detail}</span> : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="text-supplement-actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void handleApplySupplement()}
                          disabled={
                            supplementBusy ||
                            supplementApplying ||
                            isParsingResume ||
                            supplementPreview.previewItems.length === 0
                          }
                        >
                          {supplementApplying ? '填充中…' : '确认填充'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={handleDiscardSupplementPreview}
                          disabled={supplementBusy || supplementApplying}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'ai' && <AISettings dataRevision={dataRevision} />}

          {activeTab === 'data-sync' && (
            <DataSyncSettings onDataChanged={handleExternalDataChange} />
          )}

          {activeTab !== 'ai' && activeTab !== 'data-sync' && (
            <div className="options-actions">
            <button onClick={handleSave} disabled={saving} className="btn btn-primary">
              {saving ? '保存中...' : '保存设置'}
            </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  formGroup: {
    marginBottom: '20px',
    flex: 1
  },
  formRow: {
    display: 'flex',
    gap: '20px'
  },
  label: {
    display: 'block',
    marginBottom: '8px',
    fontSize: '13px',
    fontWeight: '700',
    color: '#0c2e32',
    letterSpacing: '0.01em',
  },
  input: {
    width: '100%',
    padding: '11px 13px',
    fontSize: '14px',
    border: '1px solid rgba(12, 46, 50, 0.18)',
    borderRadius: '11px',
    background: 'var(--color-surface)',
    color: '#0c2e32',
    outline: 'none',
    transition: 'border-color 0.2s, box-shadow 0.2s',
    fontFamily: 'inherit',
  },
  autoGrowTextarea: {
    minHeight: '39px',
    height: '39px',
    lineHeight: '18px',
    overflowY: 'hidden',
    resize: 'none'
  }
};

export default App;
