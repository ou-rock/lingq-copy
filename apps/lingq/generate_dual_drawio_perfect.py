import os
import xml.etree.ElementTree as ET
import xml.dom.minidom

# 构建外层 mxfile 容器
mxfile = ET.Element('mxfile', {
    'host': 'Electron',
    'modified': '2026-07-28T15:31:00.000Z',
    'agent': 'Antigravity',
    'version': '21.0.0',
    'type': 'device'
})

diagram = ET.SubElement(mxfile, 'diagram', {
    'id': 'page-1',
    'name': '9月5日发版双方案对比排期'
})

mxGraphModel = ET.SubElement(diagram, 'mxGraphModel', {
    'dx': '1600',
    'dy': '950',
    'grid': '1',
    'gridSize': '10',
    'guides': '1',
    'tooltips': '1',
    'connect': '1',
    'arrows': '1',
    'fold': '1',
    'page': '1',
    'pageScale': '1',
    'pageWidth': '1650',
    'pageHeight': '950',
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
    'style': 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=24;fontColor=#1D2129;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(title_cell, 'mxGeometry', {'x': '200', 'y': '15', 'width': '1250', 'height': '45', 'as': 'geometry'})

# 时间轴周标头 (W31 - W36)
# x 坐标拉开足够间距 (每个列宽 230px, 间距 250px)
weeks = [
    ('W31 (07.27-08.02)', '200', '#F2F3F5', '#4E5969'),
    ('W32 (08.03-08.09)', '450', '#E8F3FF', '#1664FF'),
    ('W33 (08.10-08.16)', '700', '#E8FFEA', '#14C9C9'),
    ('W34 (08.17-08.23)', '950', '#FFF7E6', '#FF7D00'),
    ('W35 (08.24-08.30)', '1200', '#F3E8FF', '#722ED1'),
    ('W36 (08.31-09.05)', '1450', '#FFECE8', '#F53F3F')
]

for idx, (w_text, x_pos, bg_color, border_color) in enumerate(weeks):
    w_cell = ET.SubElement(root, 'mxCell', {
        'id': f'w_header_{idx}',
        'value': w_text,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_color};strokeColor={border_color};fontColor={border_color};fontSize=14;fontStyle=1;align=center;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(w_cell, 'mxGeometry', {'x': x_pos, 'y': '75', 'width': '220', 'height': '40', 'as': 'geometry'})

# Swimlane 1: 元戎方案 (泳道)
yr_lane = ET.SubElement(root, 'mxCell', {
    'id': 'yr_lane',
    'value': '元戎方案 (绿色高效通道)<br/>【不用内部改动 / W32需求冻结】',
    'style': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#E8FFEA;strokeColor=#00B42A;strokeWidth=2;fontSize=14;fontColor=#0C621A;align=center;verticalAlign=middle;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(yr_lane, 'mxGeometry', {'x': '20', 'y': '135', 'width': '160', 'height': '270', 'as': 'geometry'})

# 元戎节点卡片 (y 保持统一 175px, 不重叠)
yr_nodes = [
    ('yr_n1', '1. 系统需求冻结 (W32)', '• 时间: W32 (8/3~8/7)<br/>• 给元戎系统需求冻结<br/>• 确定功能边界', '450', '175', '220', '190', '#E8F3FF', '#1664FF'),
    ('yr_n2', '2. 内部无需修改', '• 时间: W32 ~ W33<br/>• <b>我方不用内部改东西</b><br/>• 无需接口/组件重构<br/>• 风险极低，仅做环境准备', '700', '175', '220', '190', '#E8FFEA', '#00B42A'),
    ('yr_n3', '3. 首版交包给元戎 🎯', '• 节点: <b>08月20日 (W34 D4)</b><br/>• 我方准时交包给元戎<br/>• 双方拉通全流程集成联调', '950', '175', '220', '190', '#D5F5E3', '#27AE60'),
    ('yr_n4', '4. 系统测试 & V2迭代', '• 时间: W35 (8/24~8/28)<br/>• 留有整整 5 天系统回归<br/>• 充分时间修复与迭代 V2', '1200', '175', '220', '190', '#F3E8FF', '#722ED1'),
    ('yr_n5', '5. 0905 交付项目组 🏁', '• 节点: W36 (09月05日)<br/>• 测试门禁顺利闭环<br/>• <b>交付非常稳妥</b>', '1450', '175', '220', '190', '#FFECE8', '#F53F3F')
]

for n_id, n_title, n_sub, x_pos, y_pos, w, h, bg_c, border_c in yr_nodes:
    value_html = f"<b>{n_title}</b><hr style=\"margin:4px 0;border:0;border-top:1px solid {border_c};\"/><div style=\"text-align:left;font-size:12px;line-height:1.4;\">{n_sub}</div>"
    cell = ET.SubElement(root, 'mxCell', {
        'id': n_id,
        'value': value_html,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_c};strokeColor={border_c};strokeWidth=2;verticalAlign=top;spacing=8;overflow=hidden;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(cell, 'mxGeometry', {'x': x_pos, 'y': y_pos, 'width': w, 'height': h, 'as': 'geometry'})

yr_edges = [
    ('yr_e1', 'yr_n1', 'yr_n2', '需求基线'),
    ('yr_e2', 'yr_n2', 'yr_n3', '无改动负担'),
    ('yr_e3', 'yr_n3', 'yr_n4', '08/20交包'),
    ('yr_e4', 'yr_n4', 'yr_n5', '稳妥闭环')
]
for e_id, src, tgt, lbl in yr_edges:
    edge = ET.SubElement(root, 'mxCell', {
        'id': e_id,
        'value': lbl,
        'style': 'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=#00B42A;strokeWidth=2;fontSize=11;labelBackgroundColor=#FFFFFF;',
        'edge': '1',
        'parent': '1',
        'source': src,
        'target': tgt
    })
    ET.SubElement(edge, 'mxGeometry', {'relative': '1', 'as': 'geometry'})


# Swimlane 2: MMT 方案 (泳道)
mmt_lane = ET.SubElement(root, 'mxCell', {
    'id': 'mmt_lane',
    'value': 'MMT 方案 (高风险通道)<br/>【需大改CA/DEA/Licensing/SM/DSM】',
    'style': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#FFECE8;strokeColor=#F53F3F;strokeWidth=2;fontSize=14;fontColor=#991B1B;align=center;verticalAlign=middle;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(mmt_lane, 'mxGeometry', {'x': '20', 'y': '440', 'width': '160', 'height': '270', 'as': 'geometry'})

# MMT 节点卡片 (y 保持统一 480px, 宽度 220px, 高度 200px, 水平单列不重叠)
mmt_nodes = [
    ('mmt_n1', '1. 系统需求冻结 (W33)', '• 时间: W33 (8/10~8/14)<br/>• 需求冻结较元戎晚 1 周<br/>• 完成内外需求对齐', '700', '480', '220', '200', '#FFF7E6', '#FF7D00'),
    ('mmt_n2', '2. 我方紧急改 5 大模块 ⚠️', '• 时间: W33 ~ W34<br/>• <b>必须大改: CA, DEA,<br/>  Licensing, SM, DSM</b><br/>• 我方内部开发任务极其繁重', '950', '480', '220', '200', '#FFE4BA', '#F57C00'),
    ('mmt_n3', '3. 首版交包给 MMT', '• 节点: <b>08月20日 (W34 D4)</b><br/>• 我方赶工完成交包<br/>• 5大模块改动风险待验证', '1200', '480', '220', '200', '#FFECE8', '#F53F3F'),
    ('mmt_n4', '4. 0905 交付极其危险 🚨', '• 节点: W36 (09月05日)<br/>• W35留给测试时间不足5天<br/>• 任何缺陷直接引发延期!', '1450', '480', '220', '200', '#FFD8D8', '#D90000')
]

for n_id, n_title, n_sub, x_pos, y_pos, w, h, bg_c, border_c in mmt_nodes:
    value_html = f"<b>{n_title}</b><hr style=\"margin:4px 0;border:0;border-top:1px solid {border_c};\"/><div style=\"text-align:left;font-size:12px;line-height:1.4;\">{n_sub}</div>"
    cell = ET.SubElement(root, 'mxCell', {
        'id': n_id,
        'value': value_html,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_c};strokeColor={border_c};strokeWidth=2;verticalAlign=top;spacing=8;overflow=hidden;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(cell, 'mxGeometry', {'x': x_pos, 'y': y_pos, 'width': w, 'height': h, 'as': 'geometry'})

mmt_edges = [
    ('mmt_e1', 'mmt_n1', 'mmt_n2', '驱动大改'),
    ('mmt_e2', 'mmt_n2', 'mmt_n3', '08/20压线'),
    ('mmt_e3', 'mmt_n3', 'mmt_n4', '风险积聚')
]
for e_id, src, tgt, lbl in mmt_edges:
    edge = ET.SubElement(root, 'mxCell', {
        'id': e_id,
        'value': lbl,
        'style': 'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=#F53F3F;strokeWidth=2;fontSize=11;labelBackgroundColor=#FFFFFF;',
        'edge': '1',
        'parent': '1',
        'source': src,
        'target': tgt
    })
    ET.SubElement(edge, 'mxGeometry', {'relative': '1', 'as': 'geometry'})

raw_xml = ET.tostring(mxfile, encoding='utf-8')
dom = xml.dom.minidom.parseString(raw_xml)
pretty_xml = dom.toprettyxml(indent='  ', encoding='utf-8').decode('utf-8')

# 保存规范文件
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '9月5日发版双方案对比排期.drawio'), 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

with open('C:/Users/DELL/.gemini/antigravity/brain/5d3273f7-5824-4630-88af-e94db8db7afe/9月5日发版双方案对比排期.drawio', 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

print("Generate spacious, non-overlapping drawio XML successfully!")
