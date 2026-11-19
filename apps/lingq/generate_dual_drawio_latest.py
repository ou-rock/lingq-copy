import os
import xml.etree.ElementTree as ET
import xml.dom.minidom

mxfile = ET.Element('mxfile', {
    'host': 'Electron',
    'modified': '2026-07-28T15:28:00.000Z',
    'agent': 'Antigravity',
    'version': '21.0.0',
    'type': 'device'
})

diagram = ET.SubElement(mxfile, 'diagram', {
    'id': 'page-1',
    'name': '9月5日发版双方案对比排期(最新核对)'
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

ET.SubElement(root, 'mxCell', {'id': '0'})
ET.SubElement(root, 'mxCell', {'id': '1', 'parent': '0'})

# 大标题
title_cell = ET.SubElement(root, 'mxCell', {
    'id': 'title',
    'value': '📅 9月5日发版双方案对比排期 (元戎方案 vs MMT方案最新核对)',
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
    'value': '元戎方案 (绿色高效通道)\n【不用内部改动/W32冻结需求】',
    'style': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#E8FFEA;strokeColor=#00B42A;strokeWidth=2;fontSize=13;fontColor=#0C621A;align=center;verticalAlign=middle;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(yr_lane, 'mxGeometry', {'x': '20', 'y': '115', 'width': '140', 'height': '330', 'as': 'geometry'})

yr_nodes = [
    ('yr_n1', '1. 系统需求冻结(W32)', 'W32 (8/3~8/7)\n• 系统需求提前冻结\n• 给到元戎基线', '380', '135', '180', '105', '#E8F3FF', '#1664FF'),
    ('yr_n2', '2. 内部无需修改', 'W32 ~ W33 (8/3~8/14)\n• 我方不用内部改东西\n• 风险小，只做准备', '580', '135', '180', '105', '#E8FFEA', '#00B42A'),
    ('yr_n3', '3. 首版交包给元戎 🎯', 'W34 Day 4 (08/20)\n• 我方准时交包给元戎\n• 双方启动全流程联调', '780', '135', '180', '105', '#D5F5E3', '#27AE60'),
    ('yr_n4', '4. 系统测试 & V2迭代', 'W35 (8/24~8/28)\n• 5天充分系统测试\n• Bug修复与V2版本迭代', '980', '135', '180', '105', '#F3E8FF', '#722ED1'),
    ('yr_n5', '5. 0905 交付项目组 🏁', 'W36 (9月5日 周六)\n• 测试验收闭环\n• 顺利按时交付', '1180', '135', '180', '105', '#FFECE8', '#F53F3F')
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

yr_edges = [
    ('yr_e1', 'yr_n1', 'yr_n2', '需求确定'),
    ('yr_e2', 'yr_n2', 'yr_n3', '无内部工作量'),
    ('yr_e3', 'yr_n3', 'yr_n4', '08/20交包'),
    ('yr_e4', 'yr_n4', 'yr_n5', '稳妥闭环')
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
    'value': 'MMT 方案 (内部大改)\n【需改CA/DEA/Licensing/SM/DSM】',
    'style': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#FFECE8;strokeColor=#F53F3F;strokeWidth=2;fontSize=13;fontColor=#991B1B;align=center;verticalAlign=middle;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(mmt_lane, 'mxGeometry', {'x': '20', 'y': '465', 'width': '140', 'height': '380', 'as': 'geometry'})

mmt_nodes = [
    ('mmt_n1', '1. 系统需求冻结(W33)', 'W33 (8/10~8/14)\n• 需求冻结较元戎晚1周\n• 方案讨论完成', '580', '485', '180', '105', '#FFF7E6', '#FF7D00'),
    ('mmt_n2', '2. 我方改5大模块 ⚠️', 'W33 ~ W34 (8/10~8/19)\n• 必须大改: CA, DEA,\n  Licensing, SM, DSM\n• 内部开发任务繁重', '580', '630', '180', '110', '#FFE4BA', '#F57C00'),
    ('mmt_n3', '3. 首版交包给MMT', 'W34 Day 4 (08/20)\n• 我方赶工完成交包\n• 5大模块改动风险待验', '780', '485', '180', '105', '#FFECE8', '#F53F3F'),
    ('mmt_n4', '4. 联调测试极紧 🚨', 'W35 (8/24~8/28)\n• 改动面过大，极易爆雷\n• 回归修复时间严重不足', '980', '485', '180', '105', '#FFD8D8', '#D90000'),
    ('mmt_n5', '5. 0905 交付高风险 💣', 'W36 (9月5日 周六)\n• 任何缺陷均导致延期\n• 交付风险极高！', '1180', '485', '180', '105', '#FFC4C4', '#B71C1C')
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

mmt_edges = [
    ('mmt_e1', 'mmt_n1', 'mmt_n2', '驱动内部修改'),
    ('mmt_e2', 'mmt_n2', 'mmt_n3', '08/20极速拼包'),
    ('mmt_e3', 'mmt_n3', 'mmt_n4', '08/20交包'),
    ('mmt_e4', 'mmt_n4', 'mmt_n5', '风险向后传递')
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

raw_xml = ET.tostring(mxfile, encoding='utf-8')
dom = xml.dom.minidom.parseString(raw_xml)
pretty_xml = dom.toprettyxml(indent='  ', encoding='utf-8').decode('utf-8')

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '9月5日发版双方案对比排期.drawio'), 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

with open('C:/Users/DELL/.gemini/antigravity/brain/5d3273f7-5824-4630-88af-e94db8db7afe/9月5日发版双方案对比排期.drawio', 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

print("Updated dual drawio successfully with exact CA/DEA/licensing/SM/DSM details!")
