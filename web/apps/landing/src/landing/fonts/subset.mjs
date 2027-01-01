/* 改了文案，check 报缺字时重做子集：
     node src/landing/fonts/subset.mjs <放原始字体的目录> [只做哪几份，空格隔开]
   目录里要有 needs.ts 里 from 列的那些文件，各自从哪下载写在 LICENSE.txt。
   机器上要有 python3 和 fonttools、brotli；装在别处就用环境变量 PYTHON 指过去。只留页面真正用到的字 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { NEEDS } from './needs.ts';

const [source, ...only] = process.argv.slice(2);
if (!source) throw Error('Usage: node src/landing/fonts/subset.mjs <directory with the original fonts>');
const jobs = NEEDS.filter(({ file }) => !only.length || only.includes(file)).map(need => ({
  ...need,
  from: resolve(source, need.from),
  to: resolve(import.meta.dirname, need.file),
}));
const PYTHON = `
import json, os, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
for job in json.load(sys.stdin):
    options = subset.Options(hinting=False, notdef_outline=True)
    font = TTFont(job['from'], lazy=True)
    # 未来荧黑的 CID 字形通过 FDArray 取私有字典，顶层重复的子程序不会随字形裁掉。
    if job['file'].startswith('GlowSansSC-'):
        top = font['CFF '].cff.topDictIndex[0]
        if hasattr(top, 'FDArray') and hasattr(top, 'Private'):
            del top.Private
    # 先取字再固定字重：原始字体有几十兆，倒过来很慢
    cut = subset.Subsetter(options)
    cut.populate(text=job['text'])
    cut.subset(font)
    if job.get('axes'):
        axes = {}
        for axis in job['axes'].split():
            tag, value = axis.split('=')
            axes[tag] = tuple(map(float, value.split(':'))) if ':' in value else float(value)
        font = instancer.instantiateVariableFont(font, axes)
    if job.get('rename'):
        name = job['rename']
        for record in font['name'].names:
            if record.nameID in (1, 3, 4, 16, 18): record.string = name
            if record.nameID == 6: record.string = name.replace(' ', '')
    font.flavor = 'woff2'
    font.save(job['to'])
    print(job['file'], len(font.getBestCmap()), 'characters', os.path.getsize(job['to']), 'bytes', flush=True)
`;
const { status } = spawnSync(process.env.PYTHON ?? 'python3', ['-c', PYTHON], {
  input: JSON.stringify(jobs),
  stdio: ['pipe', 'inherit', 'inherit'],
});
process.exitCode = status ?? 1;
