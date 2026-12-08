export interface GuideStep {
  id: string;
  number: string;
  eyebrow: string;
  title: string;
  description: string;
  actions: string[];
  outcome: string;
  link: string;
  linkLabel: string;
}

export interface FeatureGroup {
  id: string;
  eyebrow: string;
  title: string;
  summary: string;
  features: string[];
  route: string;
  routeLabel: string;
  accent: string;
}

export interface NewFeature {
  number: string;
  badge: string;
  title: string;
  summary: string;
  highlights: string[];
  path: string;
}

export const QUICK_START_STEPS: GuideStep[] = [
  {
    id: 'import',
    number: '01',
    eyebrow: '准备素材 · 2 分钟',
    title: '导入你的第一门课程',
    description: '从你真正想读的内容开始。第一次建议粘贴 2–3 段短文，能最快进入阅读。',
    actions: [
      '进入「课程」，点击「+ 导入课程」或空状态中的「导入第一个课程」。',
      '选择文件上传、粘贴文本或网页导入，并确认目标语言。',
      '标题可以留空；文件和粘贴文本会使用正文前 20 字，网页导入会优先使用网页标题。',
    ],
    outcome: '完成标志：课程卡片出现在「我的课程」中。',
    link: '/lessons?import=1',
    linkLabel: '去导入课程',
  },
  {
    id: 'read',
    number: '02',
    eyebrow: '进入上下文 · 1 分钟',
    title: '打开课程，先读完整的一句',
    description: '点击课程卡片进入阅读器。不要急着查每个词，先根据上下文猜测句意。',
    actions: [
      '蓝色是新词、黄色是学习中、绿色是接近掌握；无色词表示已知。',
      '用「通栏」连续阅读；「分栏」对照当前句；「句子」一次一句；「听读」跟当前句；「沉浸」去掉干扰。',
      '方向键 ←/→ 或 ↑/↓ 可以翻页、换句。',
    ],
    outcome: '完成标志：你已经读完第一句，并选出了一个真正影响理解的词。',
    link: '/lessons',
    linkLabel: '打开一门课程',
  },
  {
    id: 'word',
    number: '03',
    eyebrow: '核心动作 · 2 分钟',
    title: '创建你的第一个词汇',
    description: '点击正文中的蓝色词，右侧词汇卡会展示原形、上下文、词典和释义输入框。',
    actions: [
      '先查看词典结果；合适时点击「使用此释义」，也可以手动输入后按 Enter 或「+」。',
      '添加首条释义后，这个词会进入你的全局词汇库，并从 Level 1 自动进入 Level 2。',
      '已经认识的词直接点「✓ 已知」；人名、地名等无需学习的词可按「-」忽略。',
    ],
    outcome: '完成标志：该词变成黄色，并可在「词汇」页面搜索到。',
    link: '#first-word-lab',
    linkLabel: '先做 30 秒演练',
  },
  {
    id: 'finish-page',
    number: '04',
    eyebrow: '完成一页 · 3 分钟',
    title: '听、读并完成当前页',
    description: '保存想学习的词，并标记本页已经认识的词。',
    actions: [
      '用 🔊 朗读单词、句子或整页；「跟读」会随音频高亮当前词。',
      '标准模式下可打开右侧本课词表，快速查看新词和全部单词。',
      '翻页保留词汇等级。若已认识本页剩余的新词，点击页底的“标为已知”按钮即可批量保存。',
    ],
    outcome: '标记成功后，顶栏会更新已知词和新词数量。',
    link: '#reading-manual',
    linkLabel: '查看阅读技巧',
  },
  {
    id: 'review',
    number: '05',
    eyebrow: '确认成果 · 2 分钟',
    title: '去词汇库确认，并认识复习入口',
    description: '学习不是收藏词条，而是在多次遇见和主动回忆中逐渐掌握。今天先确认成果，之后按到期时间复习。',
    actions: [
      '在「词汇」中按语言、状态、滞留天数或等级查找刚创建的词。',
      'Level 2 通常在 3 天后首次到期；当天进入「复习」显示暂无内容是正常现象。',
      '词汇到期后，从阅读器顶栏进入「复习」，可选择词→义、义→词或挖空模式。',
    ],
    outcome: '完成标志：你能在词汇库找到首词，并知道到期后从哪里开始复习。',
    link: '/vocabulary',
    linkLabel: '查看词汇库',
  },
];

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: 'courses',
    eyebrow: '基础功能 01',
    title: '课程与内容导入',
    summary: '把真实世界的内容变成可学习、可分词、可追踪进度的课程。',
    features: [
      '支持 .txt、.srt、.ass、.epub 文件和直接粘贴文本',
      '输入 URL 自动抓取网页标题与正文',
      '文件与粘贴文本过长时自动拆成多门课程',
      '按五种语言筛选，按最近导入或阅读进度排序',
      '删除课程时保留已经积累的词汇学习记录',
    ],
    route: '/lessons',
    routeLabel: '打开课程',
    accent: '#2457d6',
  },
  {
    id: 'reader',
    eyebrow: '基础功能 02',
    title: '多模式阅读器',
    summary: '在连续阅读、单句精读和全屏沉浸之间，按理解难度自由切换。',
    features: [
      '通栏、一句焦点、精读分栏、听读条，以及沉浸',
      '顶部进度、底部翻页、页面滑块和方向键导航',
      '点击单词查看原形、读音、上下文、词典与释义',
      '单句翻译、逐词朗读、整页朗读和同步跟读',
      '五种纸张主题、字号、行距、字体与高亮方式',
    ],
    route: '#reading-manual',
    routeLabel: '阅读器说明',
    accent: '#ee6b46',
  },
  {
    id: 'vocabulary',
    eyebrow: '基础功能 03',
    title: '词汇与等级',
    summary: '每一次点击都进入同一套跨课程共享的语言词汇库。',
    features: [
      'Level 1–4 表示新词、学习中、接近掌握和已知',
      'Level 5 用于忽略专有名词等内容，不参与复习',
      '词典释义可一键采用，也可手动添加多条释义',
      '记录创建日期、当前等级滞留天数和上下文例句',
      '支持语言、短语、待复习、搜索、排序与分页筛选',
    ],
    route: '/vocabulary',
    routeLabel: '管理词汇',
    accent: '#1b8c68',
  },
  {
    id: 'phrases',
    eyebrow: '进阶功能 04',
    title: '词组与专有名词',
    summary: '不把语言强行切碎成单词，保留固定搭配与真实表达。',
    features: [
      'Shift + 点击选择连续词语并创建词组',
      '整句选择后可直接进入句子模式或创建词组',
      'AI 扫描文章前段，推荐固定搭配和专有名词',
      '接受、忽略或删除推荐，结果回写到阅读器',
      '人名、地名可单个或批量标记为忽略',
    ],
    route: '#reading-manual',
    routeLabel: '学习词组操作',
    accent: '#c34d72',
  },
  {
    id: 'review-stats',
    eyebrow: '学习闭环 05',
    title: '复习与学习统计',
    summary: '用主动回忆巩固词汇，再用数据判断下一步学什么。',
    features: [
      '词→义、义→词、挖空三种复习卡片',
      'Level 2 通常 3 天、Level 3 通常 7 天后到期',
      '「记住了 / 忘记了」驱动后续间隔复习安排',
      '阅读器顶栏显示当前语言的待复习数量',
      '按语言查看已掌握、学习中、新词和课程总量',
      '词汇等级分布与每门课程的掌握进度',
    ],
    route: '/stats',
    routeLabel: '查看学习统计',
    accent: '#8b6c23',
  },
  {
    id: 'personalize',
    eyebrow: '个性化 06',
    title: '外观、声音与专注设置',
    summary: '让长时间阅读适合自己的眼睛、节奏与当前学习阶段。',
    features: [
      '全局极简模式减少颜色和冗余控件',
      '黑夜模式切换主要界面显示，并记住个人选择',
      '点击词汇自动发音，也可保留手动朗读',
      '白纸、米黄、青绿、深蓝、深灰五种阅读纸张',
      '色块、下划线或关闭高亮，可分别适配深浅主题',
    ],
    route: '/settings',
    routeLabel: '调整设置',
    accent: '#56606b',
  },
];

export const NEW_FEATURES: NewFeature[] = [
  {
    number: 'N1',
    badge: '内容入口',
    title: 'Web Importer 网页导入',
    summary: '复制文章网址即可创建课程，系统自动验证地址、识别编码并抽取可读正文。',
    highlights: ['自动提取网页标题', 'Readability 正文清洗', '失败时给出可操作提示'],
    path: '课程 → 导入课程 → 网页导入',
  },
  {
    number: 'N2',
    badge: '沉浸阅读',
    title: '五语种阅读辅助',
    summary: '辅助信息跟随语言和词汇等级出现；熟悉的词逐渐褪去提示，避免长期依赖。',
    highlights: ['通用等级颜色', '语言专属注音与结构提示', '各语言开关单独记忆'],
    path: '阅读器 → 沉浸 → 右上角阅读辅助',
  },
  {
    number: 'N3',
    badge: '复习决策',
    title: '词汇创建日与滞留天数',
    summary: '看见一个词在当前等级停了多久，用颜色预警优先处理停滞词汇。',
    highlights: ['0–3 天刚更新', '4–14 天分级提醒', '15 天以上红色警示'],
    path: '词汇 → 排序 → 滞留最久',
  },
  {
    number: 'N4',
    badge: 'AI 能力',
    title: '认知极简 · 降级改写',
    summary: '系统用你 Level 3+ 的已知词汇拆解长难句，并生成一门可回溯的新课程。',
    highlights: ['不覆盖原文', '拒绝连续二次改写', '长内容会提示截断风险'],
    path: '阅读器顶栏 → ✨ 认知极简',
  },
  {
    number: 'N5',
    badge: '专注体验',
    title: '极简模式与黑夜模式',
    summary: '极简模式降低界面噪音，黑夜模式降低暗环境刺激，两者可以独立启用。',
    highlights: ['全局同步', '浏览器本地记忆', '阅读器顶栏可快速切换极简'],
    path: '设置 → 极简模式 / 黑夜模式',
  },
  {
    number: 'N6',
    badge: '脱离母语',
    title: '沉浸式目标语释义',
    summary: '达到词汇门槛后，系统只用你已经掌握的目标语词汇解释新词。',
    highlights: ['每种语言独立门槛', '仅使用 Level 3+ 词汇', '保留母语释义折叠备用'],
    path: '设置 → 沉浸式模式',
  },
];

export const LANGUAGE_AIDS = [
  { language: '粤语', short: '粤', aids: ['等级颜色', '粤拼标注', '声调颜色'] },
  { language: '日语', short: '日', aids: ['等级颜色', '假名注音', '词性高亮'] },
  { language: '德语', short: '德', aids: ['等级颜色', '仿生加粗', '词根标注'] },
  { language: '意大利语', short: '意', aids: ['等级颜色', '仿生加粗', '词根标注'] },
  { language: '韩语', short: '韩', aids: ['等级颜色', '罗马音'] },
];

export const WORD_LEVELS = [
  { level: 1, name: '新词', detail: '尚未处理，蓝色高亮', shortcut: '1', color: '#6cb0ff' },
  { level: 2, name: '学习中', detail: '已添加释义，黄色高亮', shortcut: '2', color: '#e4bd1f' },
  { level: 3, name: '接近掌握', detail: '仍需在上下文中巩固', shortcut: '3', color: '#78aa70' },
  { level: 4, name: '已知', detail: '不再高亮，计入已掌握', shortcut: '4', color: '#3b7d58' },
  { level: 5, name: '忽略', detail: '专名等无需学习，不参与复习', shortcut: '−', color: '#8f949b' },
];
