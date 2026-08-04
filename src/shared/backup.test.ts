import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createBackupDocument,
  createBackupSummary,
  MAX_BACKUP_BYTES,
  parseAndValidateBackup,
  serializeBackup,
} from './backup.ts';
import { StorageService } from './storage.ts';
import type { BackupData } from './types.ts';

const completeData: BackupData = {
  userProfile: {
    personal: {
      name: '张三',
      gender: '男',
      birthDate: '2000-01',
      phone: '13800000000',
      email: 'test@example.com',
    },
    education: [],
    experience: [],
    projects: [],
    awards: [],
    languages: [],
    socialAccounts: [],
    customInformation: [],
    skills: ['TypeScript'],
    certifications: [],
    noWorkExperience: false,
    resume: {
      fileName: 'resume.pdf',
      fileData: 'data:application/pdf;base64,QUJD',
      fileType: 'pdf',
      uploadDate: '2026-01-01T00:00:00.000Z',
    },
  },
  llmConfig: {
    provider: 'deepseek' as never,
    apiKey: 'sk-secret',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  settings: { locale: 'zh-CN' },
};

function validJson() {
  return serializeBackup(createBackupDocument(
    completeData,
    '1.0.0',
    '2026-01-01T00:00:00.000Z',
  ));
}

function installChromeStorageMock(initial: Record<string, unknown> = {}) {
  const values = { ...initial };
  const previousChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    value: {
      runtime: {
        getManifest: () => ({ version: '1.0.0' }),
      },
      storage: {
        local: {
          get: async (keys: string | string[]) => {
            const selected = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(
              selected.filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]),
            );
          },
          set: async (entries: Record<string, unknown>) => Object.assign(values, entries),
          remove: async (keys: string | string[]) => {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key];
          },
        },
      },
    },
  });
  return {
    values,
    restore: () => {
      if (previousChrome) Object.defineProperty(globalThis, 'chrome', previousChrome);
      else delete (globalThis as { chrome?: unknown }).chrome;
    },
  };
}

test('合法 V1 文档完整保留简历和 API Key', () => {
  const result = parseAndValidateBackup(validJson());
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.document.data.userProfile?.resume?.fileData, completeData.userProfile?.resume?.fileData);
  assert.equal(result.document.data.llmConfig?.apiKey, 'sk-secret');
});

const invalidCases: Array<[string, string, string]> = [
  ['非JSON', '{', 'INVALID_JSON'],
  ['根节点数组', '[]', 'INVALID_ROOT'],
  ['缺少版本', JSON.stringify({}), 'MISSING_SCHEMA_VERSION'],
  ['未来版本', JSON.stringify({ schemaVersion: 2 }), 'UNSUPPORTED_FUTURE_VERSION'],
  ['版本非整数', JSON.stringify({ schemaVersion: 1.5 }), 'INVALID_SCHEMA_VERSION'],
];

for (const [name, raw, code] of invalidCases) {
  test(`拒绝${name}`, () => {
    const result = parseAndValidateBackup(raw);
    assert.equal(result.success, false);
    if (!result.success) assert.equal(result.error.code, code);
  });
}

test('拒绝错误的用户资料数据', () => {
  const document = JSON.parse(validJson());
  document.data.userProfile.education = {};
  const result = parseAndValidateBackup(JSON.stringify(document));
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error.code, 'INVALID_USER_PROFILE');
});

test('旧资料缺少数组字段时会补齐为空数组', () => {
  const document = JSON.parse(validJson());
  delete document.data.userProfile.education;
  delete document.data.userProfile.customInformation;
  const result = parseAndValidateBackup(JSON.stringify(document));
  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(result.document.data.userProfile?.education, []);
    assert.deepEqual(result.document.data.userProfile?.customInformation, []);
  }
});

test('拒绝非字符串简历正文', () => {
  const document = JSON.parse(validJson());
  document.data.userProfile.resume.fileData = 123;
  const result = parseAndValidateBackup(JSON.stringify(document));
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error.code, 'INVALID_USER_PROFILE');
});

test('拒绝非字符串 API Key', () => {
  const document = JSON.parse(validJson());
  document.data.llmConfig.apiKey = 123;
  const result = parseAndValidateBackup(JSON.stringify(document));
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error.code, 'INVALID_LLM_CONFIG');
});

test('拒绝超过 20 MiB 的输入', () => {
  const result = parseAndValidateBackup('x'.repeat(MAX_BACKUP_BYTES + 1));
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error.code, 'FILE_TOO_LARGE');
});

test('无效 schema 会在导入前被拒绝', () => {
  const result = parseAndValidateBackup(JSON.stringify({
    schemaVersion: 1,
    exportedAt: '2026-01-01T00:00:00.000Z',
    source: { extensionVersion: '1.0.0' },
    data: { userProfile: null, llmConfig: { apiKey: 1 }, settings: null },
  }));
  assert.equal(result.success, false);
});

test('序列化往返保留业务数据', () => {
  const document = createBackupDocument(completeData, '1.0.0', '2026-01-01T00:00:00.000Z');
  const parsed = parseAndValidateBackup(serializeBackup(document));
  assert.ok(parsed.success);
  if (!parsed.success) return;
  assert.equal(parsed.document.data.llmConfig?.apiKey, 'sk-secret');
  assert.equal(parsed.document.data.userProfile?.personal.name, '张三');
  assert.equal(createBackupSummary(parsed.document).hasApiKey, true);
  assert.equal(createBackupSummary(parsed.document).hasUserProfile, true);
});

test('旧备份中的 webdavConfig 字段会被忽略且不导入凭据', async () => {
  const raw = JSON.parse(validJson());
  raw.webdavConfig = {
    enabled: true,
    serverUrl: 'https://dav.example.com/backups/',
    username: 'user',
    password: 'secret',
  };
  const parsed = parseAndValidateBackup(JSON.stringify(raw));
  assert.ok(parsed.success);
  if (!parsed.success) return;
  assert.equal('webdavConfig' in parsed.document, false);

  const mock = installChromeStorageMock({
    webdavConfig: { enabled: true, serverUrl: 'old', username: 'u', password: 'p' },
  });
  try {
    await StorageService.replaceBusinessData(parsed.document.data);
    assert.equal(mock.values.userProfile?.personal?.name, '张三');
    // 导入不再恢复 / 覆盖 WebDAV 凭据
    assert.deepEqual(mock.values.webdavConfig, {
      enabled: true,
      serverUrl: 'old',
      username: 'u',
      password: 'p',
    });
  } finally {
    mock.restore();
  }
});

test('导入会覆盖本地业务数据', async () => {
  const mock = installChromeStorageMock({
    userProfile: { personal: { name: '旧名字' }, education: [], experience: [], projects: [], awards: [], languages: [], socialAccounts: [], customInformation: [], skills: [], certifications: [], noWorkExperience: false },
  });
  try {
    const parsed = parseAndValidateBackup(validJson());
    assert.ok(parsed.success);
    if (!parsed.success) return;
    await StorageService.replaceBusinessData(parsed.document.data);
    assert.equal(mock.values.userProfile?.personal?.name, '张三');
  } finally {
    mock.restore();
  }
});
