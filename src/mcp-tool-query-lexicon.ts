export const MCP_DISCOVERY_LEXICON_LANGUAGES = Object.freeze(['de', 'es', 'fr', 'ja', 'ko', 'pt', 'vi', 'zh'] as const);
export type McpDiscoveryLexiconLanguage = typeof MCP_DISCOVERY_LEXICON_LANGUAGES[number];

export const MCP_DISCOVERY_QUERY_CONCEPTS = Object.freeze(['read', 'list', 'recent', 'search', 'create', 'build', 'delete', 'assign', 'send', 'edit', 'message', 'channel', 'role', 'member', 'guild', 'event', 'audit', 'permission', 'pin', 'invite', 'automod'] as const);
export type McpDiscoveryQueryConcept = typeof MCP_DISCOVERY_QUERY_CONCEPTS[number];
type Vocabulary = Readonly<Record<McpDiscoveryLexiconLanguage, readonly string[]>>;

// Columns follow MCP_DISCOVERY_QUERY_CONCEPTS; alternatives are complete lexical forms
export const MCP_DISCOVERY_QUERY_VOCABULARY: Vocabulary = Object.freeze({
  vi: Object.freeze(['đọc|xem', 'liệt kê|danh sách', 'gần đây|mới nhất', 'tìm kiếm|tìm', 'tạo', 'xây dựng|dựng', 'xóa|xoá', 'gán', 'gửi', 'chỉnh sửa', 'tin nhắn', 'kênh|kênh thoại|có kênh thoại', 'vai trò', 'thành viên', 'máy chủ', 'sự kiện', 'nhật ký kiểm toán', 'quyền', 'ghim', 'lời mời', 'kiểm duyệt tự động']),
  ko: Object.freeze(['읽기|읽다|읽어|읽어 줘|확인해 줘', '목록|보여 줘', '최근|최신', '검색|찾아줘', '생성|만들기|만들어 줘', '구축', '삭제', '할당|부여|부여해 줘', '보내기|전송', '수정|편집', '메시지|메세지', '채널', '역할', '회원|멤버', '서버', '이벤트|행사', '감사 로그', '권한', '고정|핀', '초대', '자동 모더레이션']),
  ja: Object.freeze(['読む|読み取り|読んで|確認して', '一覧', '最近|最新', '検索', '作成', '構築', '削除', '割り当て|付与', '送信|送る', '編集', 'メッセージ', 'チャンネル', 'ロール|役割', 'メンバー', 'サーバー|ギルド', 'イベント', '監査|監査ログ', '権限', 'ピン留め', '招待', '自動モデレーション']),
  zh: Object.freeze(['读取|讀取|查看', '列表|列出', '最近|最新', '搜索|搜尋', '创建|創建|建立', '构建|構建|搭建', '删除|刪除', '分配', '发送|發送', '编辑|編輯', '消息|訊息', '频道|頻道', '角色|身分組', '成员|成員', '服务器|伺服器', '事件|活动|活動', '审计|審計|稽核|审计日志|審計日誌', '权限|權限', '置顶|置頂|釘選', '邀请|邀請', '自动审核|自動審核']),
  es: Object.freeze(['leer|lee|revisa', 'listar|lista|enumera', 'recientes|reciente|últimos|últimas', 'buscar|busca', 'crear|programa', 'construir|construye', 'eliminar|borrar|borra', 'asignar|asigna', 'enviar', 'editar', 'mensajes|mensaje', 'canal|canales', 'rol', 'miembro|miembros', 'servidor', 'evento|eventos', 'auditoría|registro de auditoría', 'permisos|permiso', 'fijar', 'invitación|invitaciones', 'moderación automática']),
  fr: Object.freeze(['lire|lis|consulte', 'lister|liste', 'récents|récent|derniers', 'chercher|rechercher|cherche', 'créer|crée', 'construire|construis', 'supprimer|effacer|supprime', 'attribuer|attribue', 'envoyer', 'modifier', 'messagerie', 'salon|salons|canal', '', 'membre|membres', 'serveur', 'événement|événements', "journal d'audit", 'autorisation|autorisations', 'épingler', 'inviter', 'modération automatique']),
  de: Object.freeze(['lesen|lies', 'auflisten|liste|zeige', 'neueste|kürzlich|letzten|neuesten', 'suchen|suche', 'erstellen|plane', 'bauen|baue', 'löschen|lösche', 'zuweisen|weise', 'senden', 'bearbeiten', 'nachricht|nachrichten', 'kanal|kanäle', 'rolle|rollen', 'mitglied|mitglieder', '', 'ereignis|ereignisse|veranstaltung', 'Prüfprotokoll|Auditprotokoll', 'berechtigung|berechtigungen', 'anheften', 'einladung|einladungen', 'automatische moderation']),
  pt: Object.freeze(['ler|leia|consulte', 'listar|lista|enumera|liste', 'recentes|recente|últimas|últimos', 'pesquisar|buscar|procure', 'criar|agende', 'construir|monte', 'excluir|apagar|apague', 'atribuir|atribua', 'enviar', 'editar', 'mensagem|mensagens', 'canal|canais', 'cargo|cargos', 'membro|membros', 'servidor|no servidor|no meu servidor', 'evento|eventos', 'auditoria|registro de auditoria', 'permissão|permissões', 'fixar', 'convite|convites', 'moderação automática']),
});

export const MCP_DISCOVERY_QUERY_LITERAL_GLOSSES = Object.freeze([
  Object.freeze({ language: 'vi' as const, surface: 'giải đấu', value: 'tournament' }),
]);

export const MCP_DISCOVERY_QUERY_COURTESY: Readonly<Record<McpDiscoveryLexiconLanguage, readonly string[]>> = Object.freeze({
  vi: Object.freeze(['vui lòng', 'trong', 'này', 'tất cả', 'cho', 'một', 'của tôi', 'của', 'có chữ', 'và']),
  ko: Object.freeze(['주세요', '해 주세요', '해 줘', '줘', '를', '을', '의', '에서', '에', '은', '는', '내', '이', '있는', '한 명에게', '관련', '디스코드']),
  ja: Object.freeze(['してください', 'ください', 'して', '見せて', 'を', 'の', 'で', 'に', 'は', 'と', 'が', 'この', 'について', '自分']),
  zh: Object.freeze(['请', '請', '这个', '這個', '的', '十条', '十條', '提到', '里的所有', '裡的所有', '为一位', '為一位', '在我的', '里', '裡', '帮我', '幫我', '一个', '一個', '一场', '一場']),
  es: Object.freeze(['por favor', 'los', 'las', 'el', 'la', 'de', 'todos', 'todas', 'del', 'este', 'esta', 'diez', 'un', 'una', 'en', 'mi', 'sobre', 'para']),
  fr: Object.freeze(["s'il vous plaît", 'les', 'le', 'la', 'des', 'de', 'du', 'dix', 'tous', 'un', 'une', 'ce', 'dans mon', 'pour', 'qui parlent']),
  de: Object.freeze(['bitte', 'die', 'der', 'das', 'auf dem', 'einem', 'einen', 'diesen', 'im', 'auf meinem', 'eine', 'für', 'über', 'zehn', 'alle', 'des', 'zum', 'zu']),
  pt: Object.freeze(['por favor', 'os', 'as', 'o', 'a', 'de', 'todos', 'do', 'este', 'dez', 'um', 'uma', 'meu', 'sobre', 'para']),
});

export const MCP_DISCOVERY_QUERY_NEGATIVES: Readonly<Record<McpDiscoveryLexiconLanguage, readonly string[]>> = Object.freeze({
  vi: Object.freeze(['không', 'đừng']),
  ko: Object.freeze(['하지 마', '하지마', '않', '안']),
  ja: Object.freeze(['しない', 'しません', 'しないで']),
  zh: Object.freeze(['不要', '不', '别', '別']),
  es: Object.freeze(['no', 'sin']),
  fr: Object.freeze(['ne pas', 'pas', 'sans']),
  de: Object.freeze(['nicht', 'kein', 'keine', 'ohne']),
  pt: Object.freeze(['não', 'nao', 'sem']),
});

export const MCP_DISCOVERY_QUERY_AUDIT_LOG_FORMS = Object.freeze(['nhật ký kiểm toán', '감사 로그', '監査ログ', '审计日志', '審計日誌', 'registro de auditoría', "journal d'audit", 'Prüfprotokoll', 'Auditprotokoll', 'registro de auditoria']);
