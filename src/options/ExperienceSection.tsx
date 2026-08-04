import React from 'react';
import type { ExperienceInfo, ProjectInfo } from '../shared/types';
import { sectionStyles as styles } from './sectionStyles';

interface Props {
  experience: ExperienceInfo[];
  projects: ProjectInfo[];
  skills: string[];
  noWorkExperience: boolean;
  onChangeExperience: (items: ExperienceInfo[]) => void;
  onChangeProjects: (items: ProjectInfo[]) => void;
  onChangeSkills: (skills: string[]) => void;
  onChangeNoWorkExperience: (value: boolean) => void;
}

/**
 * 实习/工作经历、项目经历与技能的编辑界面。
 * 与教育经历一致，顺序决定自动填充取用哪一条。
 */
export function ExperienceSection({
  experience,
  projects,
  skills,
  noWorkExperience,
  onChangeExperience,
  onChangeProjects,
  onChangeSkills,
  onChangeNoWorkExperience,
}: Props) {
  const updateExp = (index: number, field: keyof ExperienceInfo, value: string) => {
    const next = [...experience];
    next[index] = { ...next[index], [field]: value };
    onChangeExperience(next);
  };

  const moveExp = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= experience.length) return;
    const next = [...experience];
    [next[index], next[target]] = [next[target], next[index]];
    onChangeExperience(next);
  };

  const updateProj = (index: number, field: keyof ProjectInfo, value: string) => {
    const next = [...projects];
    next[index] = { ...next[index], [field]: value };
    onChangeProjects(next);
  };

  const moveProj = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= projects.length) return;
    const next = [...projects];
    [next[index], next[target]] = [next[target], next[index]];
    onChangeProjects(next);
  };

  return (
    <div>
      <h2 style={styles.sectionTitle}>实习 / 工作经历</h2>
      <p style={styles.description}>
        自动填充时默认使用第一条，请把最相关的经历排在最前。可区分正式工作与实习。
      </p>

      <label style={{ ...styles.label, display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <input
          type="checkbox"
          checked={noWorkExperience}
          onChange={e => onChangeNoWorkExperience(e.target.checked)}
        />
        没有正式工作经历（仅实习/项目时可勾选，对应网申「没有工作经历」）
      </label>

      {experience.length === 0 && (
        <div style={styles.empty}>还没有实习/工作经历，点击下方按钮添加，或在「简历上传」中导入。</div>
      )}

      {experience.map((item, index) => (
        <div key={item.id || index} style={styles.card}>
          <div style={styles.cardHeader}>
            <span style={styles.cardIndex}>
              {index === 0 ? '主要经历' : `经历 ${index + 1}`}
            </span>
            <div style={styles.cardActions}>
              <button onClick={() => moveExp(index, -1)} disabled={index === 0} style={styles.iconButton}>上移</button>
              <button onClick={() => moveExp(index, 1)} disabled={index === experience.length - 1} style={styles.iconButton}>下移</button>
              <button
                onClick={() => onChangeExperience(experience.filter((_, i) => i !== index))}
                style={styles.removeButton}
              >
                删除
              </button>
            </div>
          </div>

          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>经历类型</label>
              <select
                value={item.kind || 'internship'}
                onChange={e => updateExp(index, 'kind', e.target.value)}
                style={styles.input}
              >
                <option value="internship">实习经历</option>
                <option value="work">工作经历</option>
              </select>
            </div>
            <div style={styles.group}>
              <label style={styles.label}>公司 / 机构</label>
              <input
                type="text"
                value={item.company || ''}
                onChange={e => updateExp(index, 'company', e.target.value)}
                style={styles.input}
                placeholder="如 示例科技有限公司"
              />
            </div>
          </div>

          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>岗位</label>
              <input
                type="text"
                value={item.position || ''}
                onChange={e => updateExp(index, 'position', e.target.value)}
                style={styles.input}
                placeholder="如 后端开发实习生"
              />
            </div>
            <div style={styles.group}>
              <label style={styles.label}>开始时间</label>
              <input
                type="text"
                value={item.startDate || ''}
                onChange={e => updateExp(index, 'startDate', e.target.value)}
                style={styles.input}
                placeholder="如 2026.03"
              />
            </div>
            <div style={styles.group}>
              <label style={styles.label}>结束时间</label>
              <input
                type="text"
                value={item.endDate || ''}
                onChange={e => updateExp(index, 'endDate', e.target.value)}
                style={styles.input}
                placeholder="如 2026.07 或 至今"
              />
            </div>
          </div>

          <div style={styles.group}>
            <label style={styles.label}>工作内容 / 描述</label>
            <textarea
              value={item.description || ''}
              onChange={e => updateExp(index, 'description', e.target.value)}
              style={{ ...styles.textarea, minHeight: '140px' }}
              placeholder="职责、做了什么、可量化结果等，网申描述类字段会用到这段内容"
            />
          </div>
        </div>
      ))}

      <button
        onClick={() =>
          onChangeExperience([
            ...experience,
            {
              id: crypto.randomUUID(),
              kind: 'internship',
              company: '',
              position: '',
              startDate: '',
              endDate: '',
              description: '',
            },
          ])
        }
        style={styles.addButton}
      >
        + 添加实习 / 工作经历
      </button>

      <h2 style={{ ...styles.sectionTitle, marginTop: '36px' }}>项目经历</h2>
      <p style={styles.description}>
        含项目名称、角色、时间、项目链接、技术栈与描述，对应常见网申项目模块。
      </p>

      {projects.length === 0 && (
        <div style={styles.empty}>还没有项目经历，点击下方按钮添加。</div>
      )}

      {projects.map((item, index) => (
        <div key={item.id || index} style={styles.card}>
          <div style={styles.cardHeader}>
            <span style={styles.cardIndex}>项目 {index + 1}</span>
            <div style={styles.cardActions}>
              <button onClick={() => moveProj(index, -1)} disabled={index === 0} style={styles.iconButton}>上移</button>
              <button onClick={() => moveProj(index, 1)} disabled={index === projects.length - 1} style={styles.iconButton}>下移</button>
              <button
                onClick={() => onChangeProjects(projects.filter((_, i) => i !== index))}
                style={styles.removeButton}
              >
                删除
              </button>
            </div>
          </div>

          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>项目名称</label>
              <input
                type="text"
                value={item.name || ''}
                onChange={e => updateProj(index, 'name', e.target.value)}
                style={styles.input}
                placeholder="如 个人知识库助手"
              />
            </div>
            <div style={styles.group}>
              <label style={styles.label}>项目角色</label>
              <input
                type="text"
                value={item.role || ''}
                onChange={e => updateProj(index, 'role', e.target.value)}
                style={styles.input}
                placeholder="如 全栈开发"
              />
            </div>
          </div>

          <div style={styles.row}>
            <div style={styles.group}>
              <label style={styles.label}>开始时间</label>
              <input
                type="text"
                value={item.startDate || ''}
                onChange={e => updateProj(index, 'startDate', e.target.value)}
                style={styles.input}
                placeholder="如 2026.05"
              />
            </div>
            <div style={styles.group}>
              <label style={styles.label}>结束时间</label>
              <input
                type="text"
                value={item.endDate || ''}
                onChange={e => updateProj(index, 'endDate', e.target.value)}
                style={styles.input}
                placeholder="如 2026.07"
              />
            </div>
          </div>

          <div style={styles.group}>
            <label style={styles.label}>项目链接</label>
            <input
              type="text"
              value={item.link || ''}
              onChange={e => updateProj(index, 'link', e.target.value)}
              style={styles.input}
              placeholder="如 https://example.com 或 GitHub 仓库地址"
            />
          </div>

          <div style={styles.group}>
            <label style={styles.label}>技术栈</label>
            <input
              type="text"
              value={item.technologies || ''}
              onChange={e => updateProj(index, 'technologies', e.target.value)}
              style={styles.input}
              placeholder="如 React, TypeScript, FastAPI"
            />
          </div>

          <div style={styles.group}>
            <label style={styles.label}>项目描述</label>
            <textarea
              value={item.description || ''}
              onChange={e => updateProj(index, 'description', e.target.value)}
              style={{ ...styles.textarea, minHeight: '100px' }}
              placeholder="做了什么、技术要点、取得什么结果"
            />
          </div>
        </div>
      ))}

      <button
        onClick={() =>
          onChangeProjects([
            ...projects,
            {
              id: crypto.randomUUID(),
              name: '',
              role: '',
              startDate: '',
              endDate: '',
              description: '',
              technologies: '',
              link: '',
            },
          ])
        }
        style={styles.addButton}
      >
        + 添加项目经历
      </button>

      <h2 style={{ ...styles.sectionTitle, marginTop: '36px' }}>专业技能</h2>
      <p style={styles.description}>每行一条，填充技能类字段时会合并为一段文本。</p>
      <textarea
        value={skills.join('\n')}
        onChange={e => onChangeSkills(e.target.value.split('\n').map(s => s.trim()).filter(Boolean))}
        style={{ ...styles.textarea, minHeight: '140px' }}
        placeholder={'Python / FastAPI\nReact / TypeScript\nNeo4j / Elasticsearch'}
      />
    </div>
  );
}
