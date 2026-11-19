import os
import zipfile

def pack_skill(skill_dir, output_file):
    """
    将 skill 目录下的文件打包压缩为 .skill 文件 (ZIP 格式)
    """
    with zipfile.ZipFile(output_file, 'w', zipfile.ZIP_DEFLATED) as zipf:
        for root, dirs, files in os.walk(skill_dir):
            for file in files:
                abs_path = os.path.join(root, file)
                # 计算相对路径，使解压后保持标准 SKILL 目录结构
                rel_path = os.path.relpath(abs_path, skill_dir)
                zipf.write(abs_path, rel_path)
    print(f"Skill 成功打包至: {output_file}")

if __name__ == '__main__':
    skill_dir = r"C:\Users\DELL\.gemini\antigravity\skills\release_planner"
    out_path_1 = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'release_planner.skill')
    out_path_2 = r"C:\Users\DELL\.gemini\antigravity\skills\release_planner.skill"
    
    pack_skill(skill_dir, out_path_1)
    pack_skill(skill_dir, out_path_2)
