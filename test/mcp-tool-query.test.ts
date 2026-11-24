import assert from 'node:assert/strict';
import test from 'node:test';

const module = await import(new URL('../src/mcp-tool-query.ts', import.meta.url).href).catch(() => null) as {
  prepareMcpDiscoveryQuery?: (query: unknown) => Prepared;
} | null;
type Unit = { kind: 'alias' | 'literal'; value: string } | { kind: 'unknown'; ordinal: number };
type Prepared = { mode: string; evidence: null | { version: string; mode: string; lexicons: readonly string[]; matchedAliasCount: number; literalTermCount: number; unknownScriptUnits: number }; units?: readonly Unit[]; scoringQuery?: string; readOnlyIntent?: boolean };
function prepare(query: unknown): Prepared {
  assert.equal(typeof module?.prepareMcpDiscoveryQuery, 'function', 'the bounded query compiler must exist');
  return module!.prepareMcpDiscoveryQuery!(query);
}
function values(query: string): readonly string[] {
  const result = prepare(query);
  assert.equal(result.mode, 'curated-aliases', query);
  return result.units!.filter((unit): unit is Extract<Unit, { value: string }> => unit.kind !== 'unknown').map((unit) => unit.value);
}

const concepts = ['read', 'list', 'recent', 'search', 'create', 'build', 'delete', 'assign', 'send', 'edit', 'message', 'channel', 'role', 'member', 'guild', 'event', 'audit', 'permission', 'pin', 'invite', 'automod'] as const;
const cells = {
  vi: ['đọc', 'liệt kê', 'gần đây', 'tìm kiếm', 'tạo', 'xây dựng', 'xóa', 'gán', 'gửi', 'chỉnh sửa', 'tin nhắn', 'kênh', 'vai trò', 'thành viên', 'máy chủ', 'sự kiện', 'nhật ký kiểm toán', 'quyền', 'ghim', 'lời mời', 'kiểm duyệt tự động'],
  ko: ['읽기', '목록', '최근', '검색', '생성', '구축', '삭제', '할당', '보내기', '수정', '메시지', '채널', '역할', '회원', '서버', '이벤트', '감사 로그', '권한', '고정', '초대', '자동 모더레이션'],
  ja: ['読む', '一覧', '最近', '検索', '作成', '構築', '削除', '割り当て', '送信', '編集', 'メッセージ', 'チャンネル', 'ロール', 'メンバー', 'サーバー', 'イベント', '監査', '権限', 'ピン留め', '招待', '自動モデレーション'],
  zh: ['读取', '列表', '最近', '搜索', '创建', '构建', '删除', '分配', '发送', '编辑', '消息', '频道', '角色', '成员', '服务器', '事件', '审计', '权限', '置顶', '邀请', '自动审核'],
  es: ['leer', 'listar', 'recientes', 'buscar', 'crear', 'construir', 'eliminar', 'asignar', 'enviar', 'editar', 'mensajes', 'canal', 'rol', 'miembro', 'servidor', 'evento', 'auditoría', 'permisos', 'fijar', 'invitación', 'moderación automática'],
  fr: ['lire', 'lister', 'récents', 'chercher', 'créer', 'construire', 'supprimer', 'attribuer', 'envoyer', 'modifier', 'messagerie', 'salon', 'rôle', 'membre', 'serveur', 'événement', "journal d'audit", 'autorisation', 'épingler', 'inviter', 'modération automatique'],
  de: ['lesen', 'auflisten', 'neueste', 'suchen', 'erstellen', 'bauen', 'löschen', 'zuweisen', 'senden', 'bearbeiten', 'nachricht', 'kanal', 'rolle', 'mitglied', 'server', 'ereignis', 'Prüfprotokoll', 'berechtigung', 'anheften', 'einladung', 'automatische moderation'],
  pt: ['ler', 'listar', 'recentes', 'pesquisar', 'criar', 'construir', 'excluir', 'atribuir', 'enviar', 'editar', 'mensagem', 'canal', 'cargo', 'membro', 'servidor', 'evento', 'auditoria', 'permissão', 'fixar', 'convite', 'moderação automática'],
} as const;

test('query compiler supplies all eight curated concept families without reclassifying English cognates', () => {
  for (const [language, queries] of Object.entries(cells)) {
    assert.equal(queries.length, concepts.length);
    queries.forEach((query, index) => {
      const result = prepare(query);
      if (query === 'rôle' || query === 'server') {
        assert.deepEqual(result, { mode: 'legacy', evidence: null });
      } else {
        assert.equal(result.mode, 'curated-aliases', `${language}:${query}`);
        const expected = [{ kind: 'alias', value: concepts[index] }, ...(['nhật ký kiểm toán', '감사 로그', "journal d'audit", 'Prüfprotokoll'].includes(query) ? [{ kind: 'alias', value: 'log' }] : [])];
        assert.deepEqual(result.units, expected, `${language}:${query}`);
        assert.ok(result.evidence!.lexicons.includes(language), `${language}:${query}`);
      }
    });
  }
});

test('query compiler leaves English, exact identifiers and accent-only equivalents on the legacy path', () => {
  for (const query of [undefined, 'delete_messages', 'plan_role_order', 'delete a message', 'roles', 'rôles', 'read recent messages', 'audit permissions', 'audit log', 'read audit log', 'Audit-Log', 'invitation', 'server', 'ＰＬＡＮ＿ＲＯＬＥ＿ＯＲＤＥＲ']) {
    assert.deepEqual(prepare(query), { mode: 'legacy', evidence: null }, String(query));
  }
});

test('query compiler recognizes complete courteous phrases and mixed requests with fixed evidence', () => {
  const vectors: readonly [string, readonly string[]][] = [
    ['vui lòng đọc tin nhắn gần đây', ['read', 'message', 'recent']],
    ['최근 메시지 읽기 주세요', ['recent', 'message', 'read']],
    ['最近のメッセージを読む', ['recent', 'message', 'read']],
    ['请读取最近频道消息', ['read', 'recent', 'channel', 'message']],
    ['por favor leer mensajes recientes', ['read', 'message', 'recent']],
    ['lire les messages récents', ['read', 'messages', 'recent']],
    ['bitte neueste nachrichten lesen', ['recent', 'message', 'read']],
    ['por favor ler mensagens recentes', ['read', 'message', 'recent']],
    ['delete メッセージ', ['delete', 'message']],
    ['créer channel', ['create', 'channel']],
  ];
  for (const [query, expected] of vectors) assert.deepEqual(values(query), expected, query);
  const deletion = prepare('eliminar mensajes');
  assert.deepEqual(deletion.evidence, { version: 'guildcontrol-mcp-discovery-query.v1', mode: 'curated-aliases', lexicons: ['es'], matchedAliasCount: 2, literalTermCount: 0, unknownScriptUnits: 0 });
  assert.equal(deletion.readOnlyIntent, false);
  assert.equal(prepare('leer mensajes recientes').readOnlyIntent, true);
  for (const query of ['leer mensajes eliminar', 'leer messages create', 'leer messages build', 'leer messages assign', 'leer messages send', 'leer messages edit', 'tạo message']) assert.equal(prepare(query).readOnlyIntent, false, query);
});

test('query compiler preserves voiced kana, Hangul and Chinese script while folding Latin and width', () => {
  assert.deepEqual(values('チャンネルを作成してください'), ['channel', 'create']);
  assert.deepEqual(values('讀取最近頻道訊息'), ['read', 'recent', 'channel', 'message']);
  assert.deepEqual(values('編輯權限'), ['edit', 'permission']);
  assert.deepEqual(values('삭제 메시지'), ['delete', 'message']);
  assert.deepEqual(values('メッセージ'), ['message']);
  assert.deepEqual(values('메시지'), ['message']);
  assert.deepEqual(values('ELIMINAR ＭＥＮＳＡＪＥＳ'), ['delete', 'message']);
  assert.deepEqual(values('chỉnh sửa tin nhắn'), ['edit', 'message']);
  assert.deepEqual(values('modération automatique'), ['automod']);
});

test('query compiler retains unresolved barriers and literal words without substring alias matches', () => {
  const mixed = prepare('eliminar 未知消息');
  assert.equal(mixed.mode, 'curated-aliases');
  assert.deepEqual(mixed.units, [{ kind: 'alias', value: 'delete' }, { kind: 'unknown', ordinal: 0 }, { kind: 'alias', value: 'message' }]);
  assert.equal(mixed.evidence!.unknownScriptUnits, 1);
  assert.ok(mixed.scoringQuery!.includes('\ufffd'));
  assert.deepEqual(values('eliminar llamas'), ['delete', 'llamas']);
  for (const query of ['preeliminar', 'eliminarly', 'leerme', 'notmensajes', 'xmessages', 'do_not_delete_messages']) assert.deepEqual(prepare(query), { mode: 'legacy', evidence: null }, query);
  assert.deepEqual(values('eliminar eliminar mensajes mensajes'), ['delete', 'message']);
  assert.deepEqual(prepare('eliminar 未 eliminar').units, [{ kind: 'alias', value: 'delete' }, { kind: 'unknown', ordinal: 0 }]);
});

test('query compiler refuses known negative interpretations without guessing general grammar', () => {
  for (const query of ['không xóa tin nhắn', 'đừng xóa tin nhắn', '메시지 삭제하지 마', 'メッセージを削除しない', '不要删除消息', 'no eliminar mensajes', 'ne pas supprimer messages', 'nicht nachrichten löschen', 'não excluir mensagem', 'nao excluir mensagem']) {
    const result = prepare(query);
    assert.equal(result.mode, 'unrecognized', query);
    assert.deepEqual(result.units, [], query);
    assert.equal(result.scoringQuery, '');
    assert.equal(result.readOnlyIntent, false);
  }
});

test('query compiler separates supplied unsearchable input from omitted browsing and rejects whole resource overflow', () => {
  for (const query of ['', '  ', '!!!', '☃', '未知', 'العربية', '😀😀']) {
    const result = prepare(query);
    assert.equal(result.mode, 'unrecognized', query);
    assert.equal(result.evidence!.matchedAliasCount, 0);
    assert.equal(result.evidence!.literalTermCount, 0);
    assert.equal(result.readOnlyIntent, false);
  }
  assert.throws(() => prepare('x'.repeat(201)), /bounded discovery query/i);
  const literals = Array.from({ length: 64 }, (_, index) => `${String.fromCharCode(98 + Math.floor(index / 10))}${index % 10}`);
  assert.equal(prepare(`删除 ${literals.slice(0, 63).join(' ')}`).units!.length, 64);
  assert.throws(() => prepare(`删除 ${literals.join(' ')}`), /bounded discovery query/i);
  assert.equal(prepare('x'.repeat(200)).mode, 'legacy');
});

test('query compiler never coerces caller values or uses network and exposes only fixed evidence', () => {
  let callbacks = 0;
  const hostile = new Proxy({}, { get() { callbacks++; throw new Error('PRIVATE_QUERY'); }, getPrototypeOf() { callbacks++; throw new Error('PRIVATE_QUERY'); } });
  const oldFetch = globalThis.fetch;
  globalThis.fetch = (() => { callbacks++; throw new Error('NETWORK_FORBIDDEN'); }) as typeof fetch;
  try {
    for (const value of [null, 4, {}, [], hostile, { toString() { callbacks++; return 'eliminar mensajes'; } }]) assert.throws(() => prepare(value), /bounded discovery query/i);
    const result = prepare('eliminar PRIVATE_LITERAL 未');
    assert.equal(JSON.stringify(result.evidence).includes('PRIVATE_LITERAL'), false);
    assert.equal(JSON.stringify(result.evidence).includes('未'), false);
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.evidence));
    assert.ok(Object.isFrozen(result.units));
    assert.ok(Object.isFrozen(result.evidence!.lexicons));
    assert.equal(callbacks, 0);
  } finally { globalThis.fetch = oldFetch; }
});

test('query compiler explicitly admits a reviewed Japanese read form', () => {
  assert.deepEqual(values('最近のメッセージを読んでください'), ['recent', 'message', 'read']);
});

test('query compiler retains non-Latin combining marks as unresolved evidence', () => {
  assert.equal(prepare('読み\u309a取り').mode, 'unrecognized');
});

test('query compiler refuses a finite English negative in mixed requests while preserving legacy English', () => {
  for (const query of ['not eliminar mensajes', 'do not eliminar mensajes', "don't eliminar mensajes", 'never eliminar mensajes', 'without eliminar mensajes']) assert.equal(prepare(query).mode, 'unrecognized', query);
  assert.deepEqual(prepare('do not delete messages'), { mode: 'legacy', evidence: null });
});

test('query compiler keeps symbolic and unresolved script barriers beside searchable English terms', () => {
  assert.deepEqual(prepare('delete 未').units, [{ kind: 'literal', value: 'delete' }, { kind: 'unknown', ordinal: 0 }]);
  assert.deepEqual(prepare('eliminar ☃ mensajes').units, [{ kind: 'alias', value: 'delete' }, { kind: 'unknown', ordinal: 0 }, { kind: 'alias', value: 'message' }]);
  assert.deepEqual(prepare('delete\u0000メッセージ').units, [{ kind: 'literal', value: 'delete' }, { kind: 'unknown', ordinal: 0 }, { kind: 'alias', value: 'message' }]);
});

test('query compiler handles independently composed compound requests across all curated lexicons', () => {
  const phrases: readonly [string, readonly string[]][] = [
    ['vui lòng liệt kê vai trò của máy chủ', ['list', 'role', 'guild']],
    ['chỉnh sửa tin nhắn trong kênh', ['edit', 'message', 'channel']],
    ['서버의 역할 목록 주세요', ['list', 'role', 'guild']],
    ['채널 메시지 수정', ['channel', 'message', 'edit']],
    ['サーバーのロール一覧を見せてください', ['list', 'role', 'guild']],
    ['チャンネルのメッセージを編集してください', ['channel', 'message', 'edit']],
    ['請列出伺服器的角色', ['list', 'role', 'guild']],
    ['編輯頻道訊息', ['edit', 'channel', 'message']],
    ['por favor listar roles del servidor', ['list', 'roles', 'guild']],
    ['editar mensajes del canal', ['edit', 'message', 'channel']],
    ["lister les rôles du serveur, s'il vous plaît", ['list', 'roles', 'guild']],
    ['modifier les messages du salon', ['edit', 'messages', 'channel']],
    ['bitte nachrichten im kanal lesen', ['message', 'channel', 'read']],
    ['bitte Prüfprotokoll lesen', ['audit', 'log', 'read']],
    ['por favor listar cargos no meu servidor', ['list', 'role', 'guild']],
    ['editar mensagem do canal', ['edit', 'message', 'channel']],
  ];
  for (const [query, expected] of phrases) assert.deepEqual(values(query), expected, query);
});

test('query compiler recognizes only complete Portuguese no-context resources and preserves Spanish refusal', () => {
  assert.deepEqual(values('listar cargos no servidor'), ['list', 'role', 'guild']);
  assert.deepEqual(values('agende evento no meu servidor'), ['create', 'event', 'guild']);
  assert.equal(prepare('no eliminar mensajes').mode, 'unrecognized');
  assert.deepEqual(prepare('eliminar 未 eliminar mensajes').units, [{ kind: 'alias', value: 'delete' }, { kind: 'unknown', ordinal: 0 }, { kind: 'alias', value: 'message' }]);
  assert.deepEqual(prepare('eliminar 未 delete').units, [{ kind: 'alias', value: 'delete' }, { kind: 'unknown', ordinal: 0 }]);
});

test('query compiler keeps the legacy English cardinality even when the new interpretation budget is lower', () => {
  const query = Array.from({ length: 65 }, (_, index) => `${String.fromCharCode(98 + Math.floor(index / 10))}${index % 10}`).join(' ');
  assert.equal(query.length, 194);
  assert.deepEqual(prepare(query), { mode: 'legacy', evidence: null });
});

test('query compiler retains explicit audit-log specificity without turning generic checking into audit intent', () => {
  for (const query of ['nhật ký kiểm toán', '감사 로그', '監査ログ', '审计日志', '審計日誌', 'registro de auditoría', "journal d'audit", 'Prüfprotokoll', 'Auditprotokoll', 'registro de auditoria']) {
    const result = prepare(query);
    assert.deepEqual(values(query), ['audit', 'log'], query);
    assert.equal(result.evidence!.matchedAliasCount, 1, query);
  }
  for (const query of ['kiểm tra', 'prüfen', 'vérification']) assert.deepEqual(prepare(query), { mode: 'legacy', evidence: null });
});

test('query compiler orders only unambiguous curated read segments without crossing unknown evidence', () => {
  assert.deepEqual(values('列出服务器里的所有角色'), ['list', 'role', 'guild']);
  assert.deepEqual(values('lire serveur messagerie'), ['read', 'message', 'guild']);
  assert.deepEqual(values('chercher serveur salon'), ['search', 'channel', 'guild']);
  assert.deepEqual(values('lire serveur salon membre'), ['read', 'guild', 'channel', 'member']);
  assert.deepEqual(values('créer serveur salon'), ['create', 'guild', 'channel']);
  assert.deepEqual(prepare('lire serveur 未 messagerie').units, [{ kind: 'alias', value: 'read' }, { kind: 'alias', value: 'guild' }, { kind: 'unknown', ordinal: 0 }, { kind: 'alias', value: 'message' }]);
  assert.deepEqual(prepare('list guild roles'), { mode: 'legacy', evidence: null });
});

test('query compiler never treats underscore-only punctuation as a canonical name or searchable literal', () => {
  for (const query of ['_', '___', '＿＿', ' __ ', '＿ _']) {
    const result = prepare(query);
    assert.equal(result.mode, 'unrecognized', query);
    assert.deepEqual(result.units, [], query);
    assert.equal(result.scoringQuery, '', query);
  }
  for (const query of ['delete_messages', '__unknown_tool__', '_1_']) assert.deepEqual(prepare(query), { mode: 'legacy', evidence: null }, query);
});

test('query compiler applies Latin whole-word boundaries to astral code points', () => {
  const latin = '\u{1df00}';
  assert.match(latin, /\p{Script=Latin}/u);
  for (const query of [`${latin}eliminar mensajes`, `eliminar${latin} mensajes`]) {
    const result = prepare(query);
    assert.equal(result.units!.some((unit) => unit.kind === 'alias' && unit.value === 'delete'), false, query);
  }
  assert.deepEqual(values(`${latin} eliminar mensajes`).slice(-2), ['delete', 'message']);
  assert.deepEqual(values(`eliminar ${latin} mensajes`).filter((value) => value !== latin), ['delete', 'message']);
  assert.deepEqual(values('删除eliminar'), ['delete']);
});

test('query compiler retains a complete Vietnamese topic as one unmatched literal', () => {
  const result = prepare('tìm kiếm tin nhắn giải đấu');
  assert.deepEqual(result.units, [{ kind: 'alias', value: 'search' }, { kind: 'alias', value: 'message' }, { kind: 'literal', value: 'tournament' }]);
  assert.equal(result.readOnlyIntent, true);
  assert.deepEqual(result.evidence, { version: 'guildcontrol-mcp-discovery-query.v1', mode: 'curated-aliases', lexicons: ['vi'], matchedAliasCount: 2, literalTermCount: 1, unknownScriptUnits: 0 });
  assert.deepEqual(values('tìm tournament giải đấu tournament'), ['search', 'tournament']);
  assert.equal(prepare('không tìm giải đấu').mode, 'unrecognized');
});

test('query compiler recognizes complete Vietnamese voice channel phrases without dropping a bare connector', () => {
  assert.deepEqual(values('dựng máy chủ có kênh thoại'), ['build', 'guild', 'channel']);
  assert.deepEqual(values('kênh thoại'), ['channel']);
  assert.deepEqual(values('lire co messagerie'), ['read', 'co', 'message']);
  assert.deepEqual(values('dựng co máy chủ'), ['build', 'co', 'guild']);
  assert.deepEqual(values('dựng gaming có kênh thoại kiểm duyệt'), ['build', 'gaming', 'channel', 'kiem', 'duyet']);
});

test('query compiler canonicalizes Server only in a foreign guild construction segment', () => {
  assert.deepEqual(values('baue einen Server'), ['build', 'guild']);
  assert.deepEqual(values('baue Server zum Spielen'), ['build', 'guild', 'spielen']);
  for (const query of ['build a server', 'Server', 'build servers']) assert.deepEqual(prepare(query), { mode: 'legacy', evidence: null });
  assert.deepEqual(values('lire Server'), ['read', 'server']);
  assert.deepEqual(values('liste Server'), ['list', 'server']);
  assert.deepEqual(values('Server baue'), ['server', 'build']);
  assert.deepEqual(values('baue role Server'), ['build', 'role', 'server']);
  assert.deepEqual(values('kanal baue Server'), ['channel', 'build', 'server']);
  assert.deepEqual(prepare('baue 未 Server').units, [{ kind: 'alias', value: 'build' }, { kind: 'unknown', ordinal: 0 }, { kind: 'literal', value: 'server' }]);
  assert.equal(prepare('nicht baue Server').mode, 'unrecognized');
});

test('query compiler preserves global literal and canonical dedup around construction contexts', () => {
  assert.deepEqual(values('baue Server server guild'), ['build', 'guild']);
  assert.deepEqual(values('guild baue Server servers'), ['guild', 'build']);
  assert.deepEqual(values('server baue server'), ['server', 'build']);
  assert.deepEqual(prepare('baue Server 未 Server').units, [{ kind: 'alias', value: 'build' }, { kind: 'alias', value: 'guild' }, { kind: 'unknown', ordinal: 0 }]);
});
