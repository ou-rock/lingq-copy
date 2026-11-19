import os
import xml.etree.ElementTree as ET
import xml.dom.minidom

# 构建外层 mxfile 容器
mxfile = ET.Element('mxfile', {
    'host': 'Electron',
    'modified': '2026-07-28T15:15:00.000Z',
    'agent': 'Antigravity',
    'version': '21.0.0',
    'type': 'device'
})

diagram = ET.SubElement(mxfile, 'diagram', {
    'id': 'page-1',
    'name': '9月5日发版双方案对比排期'
})

mxGraphModel = ET.SubElement(diagram, 'mxGraphModel', {
    'dx': '1400',
    'dy': '900',
    'grid': '1',
    'gridSize': '10',
    'guides': '1',
    'tooltips': '1',
    'connect': '1',
    'arrows': '1',
    'fold': '1',
    'page': '1',
    'pageScale': '1',
    'pageWidth': '1400',
    'pageHeight': '900',
    'math': '0',
    'shadow': '0'
})

root = ET.SubElement(mxGraphModel, 'root')

# Base Cells
ET.SubElement(root, 'mxCell', {'id': '0'})
ET.SubElement(root, 'mxCell', {'id': '1', 'parent': '0'})

# 大标题
title_cell = ET.SubElement(root, 'mxCell', {
    'id': 'title',
    'value': '📅 9月5日发版双方案对比排期 (元戎方案 vs MMT方案)',
    'style': 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=22;fontColor=#1D2129;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(title_cell, 'mxGeometry', {'x': '200', 'y': '15', 'width': '1000', 'height': '40', 'as': 'geometry'})

# 时间轴周标头 (W31 - W36)
weeks = [
    ('W31 (07.27-08.02)', '180', '#F2F3F5', '#4E5969'),
    ('W32 (08.03-08.09)', '380', '#E8F3FF', '#1664FF'),
    ('W33 (08.10-08.16)', '580', '#E8FFEA', '#14C9C9'),
    ('W34 (08.17-08.23)', '780', '#FFF7E6', '#FF7D00'),
    ('W35 (08.24-08.30)', '980', '#F3E8FF', '#722ED1'),
    ('W36 (08.31-09.05)', '1180', '#FFECE8', '#F53F3F')
]

for idx, (w_text, x_pos, bg_color, border_color) in enumerate(weeks):
    w_cell = ET.SubElement(root, 'mxCell', {
        'id': f'w_header_{idx}',
        'value': w_text,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_color};strokeColor={border_color};fontColor={border_color};fontSize=13;fontStyle=1;align=center;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(w_cell, 'mxGeometry', {'x': x_pos, 'y': '65', 'width': '180', 'height': '35', 'as': 'geometry'})

# Swimlane 1: 元戎方案 (泳道)
yr_lane = ET.SubElement(root, 'mxCell', {
    'id': 'yr_lane',
    'value': '元戎方案 (无需接口变更)\n【低测试风险 / 高层定点前置】',
    'style': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#E8FFEA;strokeColor=#00B42A;strokeWidth=2;fontSize=13;fontColor=#0C621A;align=center;verticalAlign=middle;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(yr_lane, 'mxGeometry', {'x': '20', 'y': '115', 'width': '140', 'height': '330', 'as': 'geometry'})

# 元戎方案节点卡片
yr_nodes = [
    ('yr_n1', '1. 高层定点&协议输出', 'W31 (7/28~8/2)\n• 决策定点\n• 输出 SomeIP/DDS SDK\n• 下发 AP 协议与需求', '180', '135', '180', '100', '#E8F3FF', '#1664FF'),
    ('yr_n2', '2. 元戎修改逻辑&适配', 'W32 ~ W33 (8/3~8/14)\n• 预留 1~2 周开发\n• 适配产品形态逻辑\n• 无需接口变更', '380', '135', '380', '100', '#E8FFEA', '#00B42A'),
    ('yr_n3', '3. 元戎交软 🎯', 'W33 Day 5 (8/15)\n• 期望 08月15日 交软\n• 9月5日交付核心前置项', '580', '255', '180', '100', '#D5F5E3', '#27AE60'),
    ('yr_n4', '4. 集成出 V1 首版', 'W34 (8/17~8/21)\n• 多模块汇总集成\n• 打出 V1 集成镜像', '780', '135', '180', '100', '#FFE4BA', '#F57C00'),
    ('yr_n5', '5. 系统测试 & V2迭代', 'W35 (8/24~8/28)\n• 5天充足系统测试\n• Bug修复与V2版本迭代', '980', '135', '180', '100', '#F3E8FF', '#722ED1'),
    ('yr_n6', '6. 0905 交付项目组 🏁', 'W36 (9月5日 周六)\n• 测试验收闭环\n• 顺利按时交付', '1180', '135', '180', '100', '#FFECE8', '#F53F3F')
]

for n_id, n_title, n_sub, x_pos, y_pos, w, h, bg_c, border_c in yr_nodes:
    value_text = f"{n_title}\n---\n{n_sub}"
    cell = ET.SubElement(root, 'mxCell', {
        'id': n_id,
        'value': value_text,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_c};strokeColor={border_c};strokeWidth=2;verticalAlign=top;spacing=6;fontSize=11;align=left;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(cell, 'mxGeometry', {'x': x_pos, 'y': y_pos, 'width': w, 'height': h, 'as': 'geometry'})

# 元戎连接线
yr_edges = [
    ('yr_e1', 'yr_n1', 'yr_n2', '定点输出'),
    ('yr_e2', 'yr_n2', 'yr_n3', '1~2周开发'),
    ('yr_e3', 'yr_n3', 'yr_n4', '8/15交软'),
    ('yr_e4', 'yr_n4', 'yr_n5', '首版构建'),
    ('yr_e5', 'yr_n5', 'yr_n6', '测试闭环')
]
for e_id, src, tgt, lbl in yr_edges:
    edge = ET.SubElement(root, 'mxCell', {
        'id': e_id,
        'value': lbl,
        'style': 'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=#00B42A;strokeWidth=2;fontSize=10;labelBackgroundColor=#FFFFFF;',
        'edge': '1',
        'parent': '1',
        'source': src,
        'target': tgt
    })
    ET.SubElement(edge, 'mxGeometry', {'relative': '1', 'as': 'geometry'})


# Swimlane 2: MMT 方案 (泳道)
mmt_lane = ET.SubElement(root, 'mxCell', {
    'id': 'mmt_lane',
    'value': 'MMT 方案 (需修改 AP)\n【高交付风险 / 测试压缩】',
    'style': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#FFECE8;strokeColor=#F53F3F;strokeWidth=2;fontSize=13;fontColor=#991B1B;align=center;verticalAlign=middle;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(mmt_lane, 'mxGeometry', {'x': '20', 'y': '465', 'width': '140', 'height': '380', 'as': 'geometry'})

# MMT 方案节点卡片
mmt_nodes = [
    ('mmt_n1', '1. 产品需求沟通', 'W31 (7/27~8/2)\n• 沟通产品需求\n• W31 聊完', '180', '485', '180', '100', '#F2F3F5', '#86909C'),
    ('mmt_n2', '2. 系统需求锁定', 'W33 (8/10~8/14)\n• 内部冻结\n• 外部冻结锁定', '580', '485', '180', '100', '#FFF7E6', '#FF7D00'),
    ('mmt_n3', '3. 改 AP 矩阵文件', 'W34 (8/17~8/21)\n• 修改 AP 矩阵\n• 重新释放文件', '780', '485', '180', '100', '#FFE4BA', '#F57C00'),
    ('mmt_n4', '4. MMT交软 (首版) ⚠️', 'W35 (8/24~8/28)\n• 拖至 W35 才出首版\n• 留给测试时间极短', '980', '485', '180', '100', '#FFECE8', '#F53F3F'),
    ('mmt_n5', '5. 0905 交付项目组 🚨', 'W36 (9月5日 周六)\n• 测试仅剩 <5 天\n• 存在严重交付风险！', '1180', '485', '180', '100', '#FFD8D8', '#D90000')
]

for n_id, n_title, n_sub, x_pos, y_pos, w, h, bg_c, border_c in mmt_nodes:
    value_text = f"{n_title}\n---\n{n_sub}"
    cell = ET.SubElement(root, 'mxCell', {
        'id': n_id,
        'value': value_text,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_c};strokeColor={border_c};strokeWidth=2;verticalAlign=top;spacing=6;fontSize=11;align=left;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(cell, 'mxGeometry', {'x': x_pos, 'y': y_pos, 'width': w, 'height': h, 'as': 'geometry'})

# MMT 连接线
mmt_edges = [
    ('mmt_e1', 'mmt_n1', 'mmt_n2', '聊完评估'),
    ('mmt_e2', 'mmt_n2', 'mmt_n3', '双冻结'),
    ('mmt_e3', 'mmt_n3', 'mmt_n4', 'AP释放'),
    ('mmt_e4', 'mmt_n4', 'mmt_n5', '测试极度仓促')
]
for e_id, src, tgt, lbl in mmt_edges:
    edge = ET.SubElement(root, 'mxCell', {
        'id': e_id,
        'value': lbl,
        'style': 'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=#F53F3F;strokeWidth=2;fontSize=10;labelBackgroundColor=#FFFFFF;',
        'edge': '1',
        'parent': '1',
        'source': src,
        'target': tgt
    })
    ET.SubElement(edge, 'mxGeometry', {'relative': '1', 'as': 'geometry'})

# 转为 xml header 完整格式
raw_xml = ET.tostring(mxfile, encoding='utf-8')
dom = xml.dom.minidom.parseString(raw_xml)
pretty_xml = dom.toprettyxml(indent='  ', encoding='utf-8').decode('utf-8')

# 保存为规范标准文件
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '9月5日发版双方案对比排期.drawio'), 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

with open('C:/Users/DELL/.gemini/antigravity/brain/5d3273f7-5824-4630-88af-e94db8db7afe/9月5日发版双方案对比排期.drawio', 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

print("Generate standard mxfile drawio XML successfully!")
