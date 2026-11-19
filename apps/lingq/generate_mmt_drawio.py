import os
import xml.etree.ElementTree as ET
import xml.dom.minidom

mxfile = ET.Element('mxfile', {
    'host': 'Electron',
    'modified': '2026-07-28T16:54:00.000Z',
    'agent': 'Antigravity',
    'version': '21.0.0',
    'type': 'device'
})

diagram = ET.SubElement(mxfile, 'diagram', {
    'id': 'page-1',
    'name': 'MMT发版专属排期计划'
})

mxGraphModel = ET.SubElement(diagram, 'mxGraphModel', {
    'dx': '1500',
    'dy': '850',
    'grid': '1',
    'gridSize': '10',
    'guides': '1',
    'tooltips': '1',
    'connect': '1',
    'arrows': '1',
    'fold': '1',
    'page': '1',
    'pageScale': '1',
    'pageWidth': '1550',
    'pageHeight': '850',
    'math': '0',
    'shadow': '0'
})

root = ET.SubElement(mxGraphModel, 'root')

# Base Cells
ET.SubElement(root, 'mxCell', {'id': '0'})
ET.SubElement(root, 'mxCell', {'id': '1', 'parent': '0'})

# 1. 大标题
title_cell = ET.SubElement(root, 'mxCell', {
    'id': 'title',
    'value': '🚀 MMT 方案 - 9月5日发版专属排期计划图',
    'style': 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=24;fontColor=#1D2129;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(title_cell, 'mxGeometry', {'x': '200', 'y': '15', 'width': '1100', 'height': '40', 'as': 'geometry'})

# 2. 项目背景信息面板 (Background Info Card)
bg_card = ET.SubElement(root, 'mxCell', {
    'id': 'bg_card',
    'value': '<b>📋 方案背景与核心前提 (Context & Requirements)</b><hr style="margin:4px 0;border:0;border-top:1px solid #1664FF;"/><div style="text-align:left;font-size:12px;line-height:1.5;">1. <b>核心目标</b>：守住 <b>2026-09-05 (W36)</b> 交付给项目组的底线。<br/>2. <b>内部关键改动范围</b>：我方需同步改动 <b>CA、DEA、licensing、SM、DSM</b> 5 大核心子模块。<br/>3. <b>关键门禁卡口</b>：W34 D3 (8/19 周三) 收齐所有模块与 MMT 供应商软件包，周中打出 V1.0 首版。</div>',
    'style': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#E8F3FF;strokeColor=#1664FF;strokeWidth=2;verticalAlign=top;spacing=8;overflow=hidden;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(bg_card, 'mxGeometry', {'x': '50', 'y': '70', 'width': '1450', 'height': '95', 'as': 'geometry'})

# 3. 时间轴周标头 (W32 - W36)
weeks = [
    ('W32 (08.03-08.09)', '50', '#F2F3F5', '#4E5969'),
    ('W33 (08.10-08.16)', '350', '#E8FFEA', '#14C9C9'),
    ('W34 (08.17-08.23)', '650', '#FFF7E6', '#FF7D00'),
    ('W35 (08.24-08.30)', '950', '#F3E8FF', '#722ED1'),
    ('W36 (08.31-09.05)', '1250', '#FFECE8', '#F53F3F')
]

for idx, (w_text, x_pos, bg_color, border_color) in enumerate(weeks):
    w_cell = ET.SubElement(root, 'mxCell', {
        'id': f'w_header_{idx}',
        'value': f'<b>{w_text}</b>',
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_color};strokeColor={border_color};fontColor={border_color};fontSize=14;fontStyle=1;align=center;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(w_cell, 'mxGeometry', {'x': x_pos, 'y': '185', 'width': '250', 'height': '40', 'as': 'geometry'})

# 4. 关键排期节点卡片 (T0 ~ T5)
nodes = [
    ('T0', '[T0] AR xml 接口信息锁定', '• 时间: <b>W32 D3-D4 (08/05 - 08/06)</b><br/>• 持续工期: <b>2 天</b><br/>• 锁定 AR xml / Mail 接口定义<br/>• 为矩阵生成与举证留足时间', '50', '255', '250', '210', '#E8F3FF', '#1664FF'),
    ('T1', '[T1] AP 工程文件 / 矩阵下发', '• 时间: <b>W33 D1-D2 (08/10 - 08/11)</b><br/>• 持续工期: <b>2 天</b><br/>• 交付 AP 工程文件(矩阵文件)<br/>• MMT 供应商启动开发', '350', '255', '250', '210', '#E8FFEA', '#00B42A'),
    ('T2', '[T2] 各模块 / 供应商交软', '• 时间: <b>W33 D5 - W34 D3 (08/14 - 08/19)</b><br/>• 持续工期: <b>4 天</b><br/>• <b>含我方 CA/DEA/licensing/SM/DSM</b><br/>• MMT 供应商与内部模块集中交软', '650', '255', '250', '210', '#FFF7E6', '#FF7D00'),
    ('T3', '[T3] 软件集成出来 V1.0', '• 时间: <b>W34 D3 周中 (08/19)</b><br/>• 持续工期: <b>1 天</b><br/>• 完成全模块代码汇总与构建<br/>• 顺利打出 <b>V1.0 首版软件</b>', '650', '495', '250', '210', '#FFE4BA', '#F57C00'),
    ('T4', '[T4] 5天系统测试 & V2迭代', '• 时间: <b>W35 (08/24 - 08/28)</b><br/>• 持续工期: <b>5 天</b><br/>• 5 天完整系统回归测试<br/>• 问题闭环并迭代 <b>V2.0 补丁</b>', '950', '255', '250', '210', '#F3E8FF', '#722ED1'),
    ('T5', '[T5] 交付项目组 🏁', '• 交付点: <b>W36 (2026-09-05)</b><br/>• 里程碑目标: <b>9月5日交付</b><br/>• 达成全部质量门禁<br/>• 交付主线版给项目组', '1250', '255', '250', '210', '#FFECE8', '#F53F3F')
]

for n_id, n_title, n_sub, x_pos, y_pos, w, h, bg_c, border_c in nodes:
    value_html = f"<b>{n_title}</b><hr style=\"margin:4px 0;border:0;border-top:1px solid {border_c};\"/><div style=\"text-align:left;font-size:12px;line-height:1.45;\">{n_sub}</div>"
    cell = ET.SubElement(root, 'mxCell', {
        'id': n_id,
        'value': value_html,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_c};strokeColor={border_c};strokeWidth=2;verticalAlign=top;spacing=8;overflow=hidden;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(cell, 'mxGeometry', {'x': x_pos, 'y': y_pos, 'width': w, 'height': h, 'as': 'geometry'})

# 5. 连接线 (Edges T0 -> T1 -> T2 -> T3 -> T4 -> T5)
edges = [
    ('e0_1', 'T0', 'T1', '2天锁接口'),
    ('e1_2', 'T1', 'T2', '2天出矩阵'),
    ('e2_3', 'T2', 'T3', '交软完备'),
    ('e3_4', 'T3', 'T4', '出V1首版'),
    ('e4_5', 'T4', 'T5', '测试通过')
]

for e_id, src, tgt, lbl in edges:
    edge = ET.SubElement(root, 'mxCell', {
        'id': e_id,
        'value': lbl,
        'style': 'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=auto;html=1;strokeColor=#4E5969;strokeWidth=2;fontSize=11;labelBackgroundColor=#FFFFFF;',
        'edge': '1',
        'parent': '1',
        'source': src,
        'target': tgt
    })
    ET.SubElement(edge, 'mxGeometry', {'relative': '1', 'as': 'geometry'})

raw_xml = ET.tostring(mxfile, encoding='utf-8')
dom = xml.dom.minidom.parseString(raw_xml)
pretty_xml = dom.toprettyxml(indent='  ', encoding='utf-8').decode('utf-8')

# 保存为 MMT专属排期计划.drawio
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'MMT发版计划排期.drawio'), 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

with open('C:/Users/DELL/.gemini/antigravity/brain/5d3273f7-5824-4630-88af-e94db8db7afe/MMT发版计划排期.drawio', 'w', encoding='utf-8') as f:
    f.write(pretty_xml)

print("Generate MMT drawio plan successfully!")
