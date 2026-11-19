import os
import xml.etree.ElementTree as ET

mxGraphModel = ET.Element('mxGraphModel', {
    'dx': '1200',
    'dy': '800',
    'grid': '1',
    'gridSize': '10',
    'guides': '1',
    'tooltips': '1',
    'connect': '1',
    'arrows': '1',
    'fold': '1',
    'page': '1',
    'pageScale': '1',
    'pageWidth': '1169',
    'pageHeight': '827',
    'math': '0',
    'shadow': '0'
})

root = ET.SubElement(mxGraphModel, 'root')

# Base Cells
ET.SubElement(root, 'mxCell', {'id': '0'})
ET.SubElement(root, 'mxCell', {'id': '1', 'parent': '0'})

# 标题
title_cell = ET.SubElement(root, 'mxCell', {
    'id': 'title',
    'value': '📅 9月5日软件发版周排期计划 (W32 - W36)',
    'style': 'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=22;fontColor=#1D2129;fontStyle=1;',
    'vertex': '1',
    'parent': '1'
})
ET.SubElement(title_cell, 'mxGeometry', {'x': '180', 'y': '20', 'width': '800', 'height': '40', 'as': 'geometry'})

# 5周的里程碑标头 (W32 - W36)
weeks = [
    ('W32 (08.03-08.09)', '20', '#E8F3FF', '#1664FF'),
    ('W33 (08.10-08.16)', '240', '#E8FFEA', '#14C9C9'),
    ('W34 (08.17-08.23)', '460', '#FFF7E6', '#FF7D00'),
    ('W35 (08.24-08.30)', '680', '#F3E8FF', '#722ED1'),
    ('W36 (08.31-09.05)', '900', '#FFECE8', '#F53F3F')
]

for idx, (w_text, x_pos, bg_color, border_color) in enumerate(weeks):
    w_cell = ET.SubElement(root, 'mxCell', {
        'id': f'w_header_{idx}',
        'value': w_text,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_color};strokeColor={border_color};fontColor={border_color};fontSize=14;fontStyle=1;align=center;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(w_cell, 'mxGeometry', {'x': x_pos, 'y': '80', 'width': '200', 'height': '40', 'as': 'geometry'})

# 关键节点卡片
nodes = [
    # id, title, subtitle, x, y, width, height, bg_color, border_color
    ('n0', '0. AR xml 接口锁定', 'W32 Day 3~4 (8/5-8/6)\n• 锁死 AR xml / Mail 接口\n• 为 AP 矩阵准备留 5 天', '20', '160', '200', '110', '#F2F3F5', '#86909C'),
    ('n1', '1. AP 工程文件下发', 'W33 Day 1~2 (8/10-8/11)\n• 下发 AP 矩阵文件\n• 供应商开发启动', '240', '160', '200', '110', '#E8FFEA', '#00B42A'),
    ('n2', '2. 各模块集中交软', 'W33 Day 5 - W34 Day 3\n(8/14 - 8/19)\n• 5~6个模块及供应商交软', '350', '310', '210', '110', '#FFF7E6', '#FF7D00'),
    ('n3', '3. 软件集成出 V1.0', 'W34 Day 3 周中 (8/19)\n• 收齐全部模块代码\n• 完成 V1 首版构建', '460', '160', '200', '110', '#FFE4BA', '#F57C00'),
    ('n4', '4. 系统测试 & V2迭代', 'W35 全周 (8/24-8/28)\n• 5天系统级回归测试\n• 出 V2.0 补丁版本', '680', '160', '200', '110', '#F3E8FF', '#722ED1'),
    ('n5', '5. 交付项目组 🏁', 'W36 (9月5日 周六)\n• 达成质量门禁\n• 交付项目组底线', '900', '160', '200', '110', '#FFECE8', '#F53F3F')
]

for n_id, n_title, n_sub, x_pos, y_pos, w, h, bg_c, border_c in nodes:
    value_text = f"{n_title}\n---\n{n_sub}"
    cell = ET.SubElement(root, 'mxCell', {
        'id': n_id,
        'value': value_text,
        'style': f'rounded=1;whiteSpace=wrap;html=1;fillColor={bg_c};strokeColor={border_c};strokeWidth=2;verticalAlign=top;spacing=8;fontSize=12;align=left;',
        'vertex': '1',
        'parent': '1'
    })
    ET.SubElement(cell, 'mxGeometry', {'x': x_pos, 'y': y_pos, 'width': w, 'height': h, 'as': 'geometry'})

# 连接线
edges = [
    ('e0_1', 'n0', 'n1', '5天准备'),
    ('e1_2', 'n1', 'n2', '下发矩阵'),
    ('e2_3', 'n2', 'n3', '收齐交软'),
    ('e3_4', 'n3', 'n4', '提交V1'),
    ('e4_5', 'n4', 'n5', '测试闭环')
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

xml_str = ET.tostring(mxGraphModel, encoding='utf-8').decode('utf-8')

# 保存到两个路径
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'release_plan.drawio'), 'w', encoding='utf-8') as f:
    f.write(xml_str)

with open('C:/Users/DELL/.gemini/antigravity/brain/5d3273f7-5824-4630-88af-e94db8db7afe/release_plan.drawio', 'w', encoding='utf-8') as f:
    f.write(xml_str)

print("Generate drawio file successfully!")
