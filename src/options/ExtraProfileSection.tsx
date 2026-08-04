import type {
  AwardInfo,
  CertificationInfo,
  LanguageInfo,
  SocialAccountInfo,
} from '../shared/types';
import { sectionStyles as styles } from './sectionStyles';

interface Props {
  awards: AwardInfo[];
  languages: LanguageInfo[];
  socialAccounts: SocialAccountInfo[];
  certifications: CertificationInfo[];
  onChangeAwards: (items: AwardInfo[]) => void;
  onChangeLanguages: (items: LanguageInfo[]) => void;
  onChangeSocialAccounts: (items: SocialAccountInfo[]) => void;
  onChangeCertifications: (items: CertificationInfo[]) => void;
}

const LANGUAGE_OPTIONS = ['英语', '日语', '韩语', '法语', '德语', '西班牙语', '普通话', '粤语', '其他'];
const PROFICIENCY_OPTIONS = [
  '了解',
  '一般',
  '熟练',
  '精通',
  '母语',
  'CET-4',
  'CET-6',
  'TEM-4',
  'TEM-8',
  'TOEFL',
  'IELTS',
];
const PLATFORM_OPTIONS = [
  'GitHub',
  '个人网站',
  '博客',
  '掘金',
  '知乎',
  'LinkedIn',
  'B站',
  '其他',
];

/**
 * 获奖 / 语言 / 证书 / 社交账号等补充资料编辑区。
 * 字段来自常见网申表单，占位为虚构示例，不预填真实个人信息。
 */
export function ExtraProfileSection({
  awards,
  languages,
  socialAccounts,
  certifications,
  onChangeAwards,
  onChangeLanguages,
  onChangeSocialAccounts,
  onChangeCertifications,
}: Props) {
  const updateAward = (index: number, field: keyof AwardInfo, value: string) => {
    const next = [...awards];
    next[index] = { ...next[index], [field]: value };
    onChangeAwards(next);
  };

  const updateLanguage = (index: number, field: keyof LanguageInfo, value: string) => {
    const next = [...languages];
    next[index] = { ...next[index], [field]: value };
    onChangeLanguages(next);
  };

  const updateSocial = (index: number, field: keyof SocialAccountInfo, value: string) => {
    const next = [...socialAccounts];
    next[index] = { ...next[index], [field]: value };
    onChangeSocialAccounts(next);
  };

  const updateCert = (index: number, field: keyof CertificationInfo, value: string) => {
    const next = [...certifications];
    next[index] = { ...next[index], [field]: value };
    onChangeCertifications(next);
  };

  return (
    <div>
      <h2 style={styles.sectionTitle}>获奖信息</h2>
      <p style={styles.description}>
        对应网申中的「获奖」模块，可填写竞赛、奖学金、荣誉称号等。
      </p>

      {awards.length === 0 && (
        <div style={styles.empty}>还没有获奖记录，点击下方按钮添加。</div>
      )}

      {awards.map((item, index) => (
        <div key={item.id || index} style={styles.card}>
          <div style={styles.cardHeader}>
            <span style={styles.cardIndex}>获奖 {index + 1}</span>
            <button
              onClick={() => onChangeAwards(awards.filter((_, i) => i !== index))}
              style={styles.removeButton}
            >
              删除
            </button>
          </div>
          <div style={styles.group}>
            <label style={styles.label}>获奖名称</label>
            <input
              type="text"
              value={item.name || ''}
              onChange={e => updateAward(index, 'name', e.target.value)}
              style={styles.input}
              placeholder="如 某建模竞赛国家三等奖"
            />
          </div>
          <div style={styles.group}>
            <label style={styles.label}>获奖时间</label>
            <input
              type="text"
              value={item.date || ''}
              onChange={e => updateAward(index, 'date', e.target.value)}
              style={styles.input}
              placeholder="如 2024 或 2024-11"
            />
          </div>
          <div style={styles.group}>
            <label style={styles.label}>描述</label>
            <textarea
              value={item.description || ''}
              onChange={e => updateAward(index, 'description', e.target.value)}
              style={{ ...styles.textarea, minHeight: '80px' }}
              placeholder="可选：补充奖项级别、排名或简要说明"
            />
          </div>
        </div>
      ))}

      <button
        onClick={() =>
          onChangeAwards([
            ...awards,
            { id: crypto.randomUUID(), name: '', date: '', description: '' },
          ])
        }
        style={styles.addButton}
      >
        添加获奖信息
      </button>

      <h2 style={{ ...styles.sectionTitle, marginTop: '36px' }}>语言能力</h2>
      <p style={styles.description}>对应网申中的语言 / 精通程度下拉项。</p>

      {languages.length === 0 && (
        <div style={styles.empty}>还没有语言能力，点击下方按钮添加。</div>
      )}

      {languages.map((item, index) => (
        <div key={item.id || index} style={styles.card}>
          <div style={styles.cardHeader}>
            <span style={styles.cardIndex}>语言 {index + 1}</span>
            <button
              onClick={() => onChangeLanguages(languages.filter((_, i) => i !== index))}
              style={styles.removeButton}
            >
              删除
            </button>
          </div>
          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>语言</label>
              <select
                value={item.language || ''}
                onChange={e => updateLanguage(index, 'language', e.target.value)}
                style={styles.input}
              >
                <option value="">请选择</option>
                {LANGUAGE_OPTIONS.map(option => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            </div>
            <div style={styles.group}>
              <label style={styles.label}>精通程度</label>
              <select
                value={item.proficiency || ''}
                onChange={e => updateLanguage(index, 'proficiency', e.target.value)}
                style={styles.input}
              >
                <option value="">请选择</option>
                {PROFICIENCY_OPTIONS.map(option => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      ))}

      <button
        onClick={() =>
          onChangeLanguages([
            ...languages,
            { id: crypto.randomUUID(), language: '', proficiency: '' },
          ])
        }
        style={styles.addButton}
      >
        添加语言能力
      </button>

      <h2 style={{ ...styles.sectionTitle, marginTop: '36px' }}>证书资质</h2>
      <p style={styles.description}>如软考、云厂商认证、英语四六级等。</p>

      {certifications.length === 0 && (
        <div style={styles.empty}>还没有证书记录，点击下方按钮添加。</div>
      )}

      {certifications.map((item, index) => (
        <div key={item.id || index} style={styles.card}>
          <div style={styles.cardHeader}>
            <span style={styles.cardIndex}>证书 {index + 1}</span>
            <button
              onClick={() => onChangeCertifications(certifications.filter((_, i) => i !== index))}
              style={styles.removeButton}
            >
              删除
            </button>
          </div>
          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>证书名称</label>
              <input
                type="text"
                value={item.name || ''}
                onChange={e => updateCert(index, 'name', e.target.value)}
                style={styles.input}
                placeholder="如 英语六级"
              />
            </div>
            <div style={styles.group}>
              <label style={styles.label}>颁发机构</label>
              <input
                type="text"
                value={item.issuer || ''}
                onChange={e => updateCert(index, 'issuer', e.target.value)}
                style={styles.input}
                placeholder="可留空"
              />
            </div>
          </div>
          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>获得时间</label>
              <input
                type="text"
                value={item.date || ''}
                onChange={e => updateCert(index, 'date', e.target.value)}
                style={styles.input}
                placeholder="如 2023-06"
              />
            </div>
            <div style={styles.group}>
              <label style={styles.label}>证书编号</label>
              <input
                type="text"
                value={item.credentialId || ''}
                onChange={e => updateCert(index, 'credentialId', e.target.value)}
                style={styles.input}
                placeholder="可留空"
              />
            </div>
          </div>
        </div>
      ))}

      <button
        onClick={() =>
          onChangeCertifications([
            ...certifications,
            { id: crypto.randomUUID(), name: '', issuer: '', date: '', credentialId: '' },
          ])
        }
        style={styles.addButton}
      >
        添加证书
      </button>

      <h2 style={{ ...styles.sectionTitle, marginTop: '36px' }}>社交账号</h2>
      <p style={styles.description}>对应网申中的社交平台 + URL / ID。</p>

      {socialAccounts.length === 0 && (
        <div style={styles.empty}>还没有社交账号，点击下方按钮添加。</div>
      )}

      {socialAccounts.map((item, index) => (
        <div key={item.id || index} style={styles.card}>
          <div style={styles.cardHeader}>
            <span style={styles.cardIndex}>账号 {index + 1}</span>
            <button
              onClick={() => onChangeSocialAccounts(socialAccounts.filter((_, i) => i !== index))}
              style={styles.removeButton}
            >
              删除
            </button>
          </div>
          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>社交平台</label>
              <select
                value={item.platform || ''}
                onChange={e => updateSocial(index, 'platform', e.target.value)}
                style={styles.input}
              >
                <option value="">请选择</option>
                {PLATFORM_OPTIONS.map(option => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            </div>
            <div style={styles.group}>
              <label style={styles.label}>URL / ID</label>
              <input
                type="text"
                value={item.url || ''}
                onChange={e => updateSocial(index, 'url', e.target.value)}
                style={styles.input}
                placeholder="如 https://github.com/example"
              />
            </div>
          </div>
        </div>
      ))}

      <button
        onClick={() =>
          onChangeSocialAccounts([
            ...socialAccounts,
            { id: crypto.randomUUID(), platform: '', url: '' },
          ])
        }
        style={styles.addButton}
      >
        添加社交账号
      </button>
    </div>
  );
}
