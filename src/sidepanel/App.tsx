import { useEffect, useState } from 'react';
import { MessageService } from '../shared/message';
import type {
  AwardInfo,
  CustomInformation,
  EducationInfo,
  ExperienceInfo,
  FocusedFieldFailureReason,
  FocusedFieldWriteResult,
  LanguageInfo,
  ProjectInfo,
  SocialAccountInfo,
  UserProfile,
} from '../shared/types';

type Status = {
  kind: 'idle' | 'working' | 'success' | 'warning' | 'error';
  text: string;
  manualValue?: string;
};

type FieldSpec<T> = {
  key: keyof T;
  label: string;
};

type DocumentPictureInPictureApi = {
  window: Window | null;
  requestWindow(options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
    preferInitialWindowPlacement?: boolean;
  }): Promise<Window>;
};

const personalFields: FieldSpec<{
  name: string;
  gender: string;
  birthDate: string;
  phone: string;
  email: string;
  wechat: string;
  politicalStatus: string;
  ethnicity: string;
  hometown: string;
  currentAddress: string;
  workYears: string;
  expectedLocation: string;
  availableDate: string;
  idCard: string;
}>[] = [
  { key: 'name', label: '姓名' },
  { key: 'gender', label: '性别' },
  { key: 'birthDate', label: '出生日期' },
  { key: 'phone', label: '手机号' },
  { key: 'email', label: '邮箱' },
  { key: 'wechat', label: '微信号' },
  { key: 'politicalStatus', label: '政治面貌' },
  { key: 'ethnicity', label: '民族' },
  { key: 'hometown', label: '籍贯' },
  { key: 'currentAddress', label: '现居地' },
  { key: 'workYears', label: '工作年限' },
  { key: 'expectedLocation', label: '期望地点' },
  { key: 'availableDate', label: '预计入职' },
  { key: 'idCard', label: '身份证号' },
];

const educationFields: FieldSpec<EducationInfo>[] = [
  { key: 'school', label: '学校' },
  { key: 'college', label: '学院' },
  { key: 'educationType', label: '学历类型' },
  { key: 'major', label: '专业' },
  { key: 'degree', label: '学历' },
  { key: 'startDate', label: '入学时间' },
  { key: 'endDate', label: '毕业时间' },
  { key: 'gpa', label: 'GPA / 成绩' },
  { key: 'ranking', label: '专业排名' },
];

const experienceFields: FieldSpec<ExperienceInfo>[] = [
  { key: 'kind', label: '经历类型' },
  { key: 'company', label: '公司 / 机构' },
  { key: 'position', label: '岗位' },
  { key: 'startDate', label: '开始时间' },
  { key: 'endDate', label: '结束时间' },
  { key: 'description', label: '工作内容' },
];

const projectFields: FieldSpec<ProjectInfo>[] = [
  { key: 'name', label: '项目名称' },
  { key: 'role', label: '角色' },
  { key: 'startDate', label: '开始时间' },
  { key: 'endDate', label: '结束时间' },
  { key: 'link', label: '项目链接' },
  { key: 'technologies', label: '技术栈' },
  { key: 'description', label: '项目描述' },
];

const awardFields: FieldSpec<AwardInfo>[] = [
  { key: 'name', label: '获奖名称' },
  { key: 'date', label: '获奖时间' },
  { key: 'description', label: '描述' },
];

const languageFields: FieldSpec<LanguageInfo>[] = [
  { key: 'language', label: '语言' },
  { key: 'proficiency', label: '精通程度' },
];

const socialFields: FieldSpec<SocialAccountInfo>[] = [
  { key: 'platform', label: '社交平台' },
  { key: 'url', label: 'URL / ID' },
];

const reasonText: Record<FocusedFieldFailureReason, string> = {
  NO_ACTIVE_TAB: '当前没有可写入的网页',
  NO_CONTENT_SCRIPT: '当前页面不支持扩展写入',
  NO_FOCUSED_FIELD: '请先点击网页中的目标输入框',
  FIELD_DETACHED: '目标输入框已被页面刷新，请重新点击',
  FIELD_NOT_WRITABLE: '目标控件不可写',
  VALUE_REJECTED: '页面拒绝了该值',
  RESTRICTED_PAGE: '浏览器限制页面不允许写入',
};

const searchParams = new URLSearchParams(window.location.search);
const targetWindowId = Number(searchParams.get('targetWindowId'));
const shouldAutoPin = searchParams.get('autoPin') === '1';

export default function App() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [workingKey, setWorkingKey] = useState<string | null>(null);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [status, setStatus] = useState<Status>({
    kind: 'idle',
    text: '先点网页输入框，再点下方字段即可填入',
  });

  useEffect(() => {
    void loadProfile();
    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName === 'local' && changes.userProfile) {
        void loadProfile();
      }
    };
    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => chrome.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  // 独立弹窗打开时提示置顶：Document PiP 需要用户手势，无法在加载时自动完成
  useEffect(() => {
    if (!shouldAutoPin || loading) return;
    setStatus({
      kind: 'warning',
      text: '浮窗已打开。需要一直压在网页上时，请点右上角「置顶」',
    });
  }, [loading]);

  const loadProfile = async () => {
    setLoading(true);
    const response = await MessageService.sendMessage<UserProfile>({
      type: 'GET_USER_PROFILE',
    });
    setProfile(response.success && response.data ? response.data : null);
    setLoading(false);
  };

  const copyValue = async (value: string, prefix: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus({ kind: 'warning', text: `${prefix}，已复制到剪贴板` });
    } catch {
      setStatus({
        kind: 'error',
        text: `${prefix}，复制也失败，请手动复制下方内容`,
        manualValue: value,
      });
    }
  };

  const handleFieldClick = async (key: string, value: string) => {
    if (!value.trim() || workingKey) return;
    setWorkingKey(key);
    setStatus({ kind: 'working', text: '正在写入网页输入框...' });

    try {
      const query = Number.isInteger(targetWindowId) && targetWindowId >= 0
        ? { active: true, windowId: targetWindowId }
        : { active: true, currentWindow: true };
      const [tab] = await chrome.tabs.query(query);
      if (!tab?.id) {
        await copyValue(value, '当前没有活动网页');
        return;
      }

      const response = await MessageService.sendMessage<FocusedFieldWriteResult>({
        type: 'WRITE_FOCUSED_FIELD',
        payload: { tabId: tab.id, value },
      });

      if (response.success && response.data?.written) {
        setStatus({ kind: 'success', text: '已写入网页输入框' });
        window.setTimeout(() => {
          setStatus({
            kind: 'idle',
            text: '先点网页输入框，再点下方字段即可填入',
          });
        }, 1600);
        return;
      }

      const reason = response.data?.reason;
      const message = reason ? reasonText[reason] : (response.error || '网页写入失败');
      await copyValue(value, message);
    } catch (error) {
      await copyValue(
        value,
        error instanceof Error ? error.message : '网页写入失败'
      );
    } finally {
      setWorkingKey(null);
    }
  };

  const handlePictureInPicture = async (): Promise<boolean> => {
    if (pipWindow && !pipWindow.closed) {
      pipWindow.close();
      return false;
    }

    // 已在文档画中画壳（iframe）内打开时，无需再嵌套置顶
    if (window !== window.top) {
      setStatus({ kind: 'success', text: '已在置顶小窗中' });
      return true;
    }

    const api = (
      window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi }
    ).documentPictureInPicture;
    if (!api?.requestWindow) {
      setStatus({
        kind: 'warning',
        text: '当前浏览器未开放文档画中画，无法使用置顶小窗',
      });
      return false;
    }

    try {
      const root = document.getElementById('root');
      if (!root) throw new Error('信息面板尚未加载完成');

      const openerDocument = document;
      const pictureWindow = await api.requestWindow({
        width: 420,
        height: 760,
        disallowReturnToOpener: true,
        preferInitialWindowPlacement: true,
      });

      copyStylesToPictureWindow(openerDocument, pictureWindow.document);
      pictureWindow.document.title = '网申信息置顶小窗';
      pictureWindow.document.body.appendChild(root);
      setPipWindow(pictureWindow);

      pictureWindow.addEventListener('pagehide', () => {
        if (root.ownerDocument !== openerDocument) {
          openerDocument.body.appendChild(root);
        }
        setPipWindow(null);
        setStatus({ kind: 'idle', text: '已退出置顶小窗' });
      }, { once: true });

      if (Number.isInteger(targetWindowId) && targetWindowId >= 0) {
        await chrome.windows.update(targetWindowId, { focused: true }).catch(() => undefined);
      }
      setStatus({ kind: 'success', text: '已置顶，可继续在网页操作' });
      return true;
    } catch {
      setStatus({
        kind: 'warning',
        text: '当前浏览器未开放文档画中画，无法使用置顶小窗',
      });
      return false;
    }
  };

  if (loading) {
    return <main className="panel-state">正在加载信息...</main>;
  }

  if (!profile) {
    return (
      <main className="panel-state">
        <img
          className="brand-mark"
          src={chrome.runtime.getURL('icons/icon128.png')}
          alt=""
          aria-hidden="true"
        />
        <h1>信息浮窗</h1>
        <p>尚未保存个人信息。填好资料后，可在此逐项点写入网页表单。</p>
        <button className="primary-action" onClick={() => chrome.runtime.openOptionsPage()}>
          设置个人信息
        </button>
      </main>
    );
  }

  const personalRecord = {
    id: 'personal',
    name: profile.personal?.name || '',
    gender: profile.personal?.gender || '',
    birthDate: profile.personal?.birthDate || '',
    phone: profile.personal?.phone || '',
    email: profile.personal?.email || '',
    wechat: profile.personal?.wechat || '',
    politicalStatus: profile.personal?.politicalStatus || '',
    ethnicity: profile.personal?.ethnicity || '',
    hometown: profile.personal?.hometown || '',
    currentAddress: profile.personal?.currentAddress || '',
    workYears: profile.personal?.workYears || '',
    expectedLocation: profile.personal?.expectedLocation || '',
    availableDate: profile.personal?.availableDate || '',
    idCard: profile.personal?.idCard || '',
  };

  return (
    <main className="panel">
      <header className="panel-header">
        <div className="brand-row">
          <img
            className="brand-mark"
            src={chrome.runtime.getURL('icons/icon128.png')}
            alt=""
            aria-hidden="true"
          />
          <div>
            <h1>信息浮窗</h1>
            <p>一键填充漏项时用：点网页框 → 点这里的字段</p>
          </div>
        </div>
        <div className="header-actions">
          {window === window.top ? (
            <button className="pip-button" onClick={() => void handlePictureInPicture()}>
              {pipWindow && !pipWindow.closed ? '退出置顶' : '置顶'}
            </button>
          ) : (
            <span className="pip-button" style={{ opacity: 0.85, pointerEvents: 'none' }}>
              已置顶
            </span>
          )}
          <button className="settings-button" onClick={() => chrome.runtime.openOptionsPage()}>
            设置
          </button>
        </div>
      </header>

      {(status.kind !== 'idle' || status.manualValue) && (
        <div className={`status status-${status.kind}`} role="status">
          <span>{status.text}</span>
          {status.manualValue && (
            <textarea
              className="manual-copy"
              readOnly
              value={status.manualValue}
              onFocus={event => event.currentTarget.select()}
            />
          )}
        </div>
      )}

      <RecordSection
        title="基本信息"
        records={[personalRecord]}
        fields={personalFields}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
        getTitle={() => profile.personal?.name || '个人信息'}
        defaultOpen
      />
      <RecordSection
        title="教育经历"
        records={profile.education}
        fields={educationFields}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
        getTitle={(record, index) => record.school || `教育经历 ${index + 1}`}
        defaultOpen
      />
      <RecordSection
        title="实习 / 工作"
        records={profile.experience}
        fields={experienceFields}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
        getTitle={(record, index) => record.company || `经历 ${index + 1}`}
        defaultOpen
      />
      <RecordSection
        title="项目经历"
        records={profile.projects}
        fields={projectFields}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
        getTitle={(record, index) => record.name || `项目经历 ${index + 1}`}
      />
      <RecordSection
        title="获奖信息"
        records={profile.awards || []}
        fields={awardFields}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
        getTitle={(record, index) => record.name || `获奖 ${index + 1}`}
      />
      <RecordSection
        title="语言能力"
        records={profile.languages || []}
        fields={languageFields}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
        getTitle={(record, index) => record.language || `语言 ${index + 1}`}
      />
      <RecordSection
        title="社交账号"
        records={profile.socialAccounts || []}
        fields={socialFields}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
        getTitle={(record, index) => record.platform || `账号 ${index + 1}`}
      />
      <CustomInformationSection
        records={profile.customInformation || []}
        workingKey={workingKey}
        onFieldClick={handleFieldClick}
      />
    </main>
  );
}

function CustomInformationSection({
  records,
  workingKey,
  onFieldClick,
}: {
  records: CustomInformation[];
  workingKey: string | null;
  onFieldClick: (key: string, value: string) => void;
}) {
  return (
    <details className="record-section">
      <summary>
        <span>自定义信息</span>
        <span className="count">{records.length}</span>
      </summary>
      {records.length === 0 ? (
        <p className="empty-text">暂无自定义信息</p>
      ) : (
        <div className="custom-field-list">
          {records.map((record, index) => {
            const value = record.content.trim();
            const key = `自定义信息-${record.id}`;
            return (
              <button
                className="field-button custom-field-button"
                key={record.id}
                disabled={!value || Boolean(workingKey)}
                onClick={() => onFieldClick(key, value)}
                title={value ? '点击写入网页当前输入框' : '该字段未填写'}
              >
                <span className="field-label">
                  {record.name.trim() || `自定义信息 ${index + 1}`}
                </span>
                <span className={value ? 'field-value' : 'field-value empty-value'}>
                  {value || '未填写'}
                </span>
                {workingKey === key && <span className="field-working">写入中</span>}
              </button>
            );
          })}
        </div>
      )}
    </details>
  );
}

function copyStylesToPictureWindow(source: Document, target: Document): void {
  for (const styleSheet of Array.from(source.styleSheets)) {
    try {
      const style = target.createElement('style');
      style.textContent = Array.from(styleSheet.cssRules)
        .map(rule => rule.cssText)
        .join('\n');
      target.head.appendChild(style);
    } catch {
      if (!styleSheet.href) continue;
      const link = target.createElement('link');
      link.rel = 'stylesheet';
      link.href = styleSheet.href;
      target.head.appendChild(link);
    }
  }
}

function RecordSection<T extends { id: string }>({
  title,
  records,
  fields,
  workingKey,
  onFieldClick,
  getTitle,
  defaultOpen = false,
}: {
  title: string;
  records: T[];
  fields: FieldSpec<T>[];
  workingKey: string | null;
  onFieldClick: (key: string, value: string) => void;
  getTitle: (record: T, index: number) => string;
  defaultOpen?: boolean;
}) {
  return (
    <details className="record-section" open={defaultOpen}>
      <summary>
        <span>{title}</span>
        <span className="count">{records.length}</span>
      </summary>
      {records.length === 0 ? (
        <p className="empty-text">暂无{title}</p>
      ) : (
        <div className="record-list">
          {records.map((record, recordIndex) => (
            <article className="record-card" key={record.id}>
              <h2>{getTitle(record, recordIndex)}</h2>
              <div className="field-list">
                {fields.map(field => {
                  let value = String(record[field.key] ?? '');
                  if (String(field.key) === 'kind') {
                    value =
                      value === 'work'
                        ? '工作经历'
                        : value === 'internship'
                          ? '实习经历'
                          : value;
                  }
                  const key = `${title}-${record.id}-${String(field.key)}`;
                  const empty = value.trim() === '';
                  return (
                    <button
                      className="field-button"
                      key={String(field.key)}
                      disabled={empty || Boolean(workingKey)}
                      onClick={() => onFieldClick(key, value)}
                      title={empty ? '该字段未填写' : '点击写入网页当前输入框'}
                    >
                      <span className="field-label">{field.label}</span>
                      <span className={empty ? 'field-value empty-value' : 'field-value'}>
                        {empty ? '未填写' : value}
                      </span>
                      {workingKey === key && <span className="field-working">写入中</span>}
                    </button>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      )}
    </details>
  );
}
