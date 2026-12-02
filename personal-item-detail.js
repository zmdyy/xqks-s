(function(root){
'use strict';

const $ = id => document.getElementById(id);

function itemRecord(raw) {
    if (raw != null && typeof raw === 'object') return raw;
    return raw == null ? null : {score:raw};
}

function itemScore(value) {
    return hasMeaningfulValue(value) ? collectiveScoreNumber(value) : null;
}

function answerText(value) {
    return hasMeaningfulValue(value) ? String(value).trim() : '';
}

function answerKey(value) {
    const text = String(value).normalize('NFKC').trim().toUpperCase();
    const letters = text.replace(/[\s、，,;；/]+/g, '');
    return /^[A-H]{1,8}$/.test(letters) ? [...letters].sort().join('') : text;
}

function isDetailItem(key, record, definition) {
    return record && !record.summaryOf && !definition?.summaryOf && !/^(全卷|[0-9一二三]+卷)$/.test(definition?.name || key);
}

function collectSubjectItems(student, students, headers, subject) {
    const definitions = headers.find(header => header.name === subject)?.subScoreQuestionMap || {};
    const items = new Map();
    for (const peer of students) {
        for (const [key, raw] of Object.entries(peer.subjects?.[subject]?.subScores || {})) {
            const record = itemRecord(raw);
            const definition = Object.hasOwn(definitions, key) ? definitions[key] : null;
            if (!isDetailItem(key, record, definition)) continue;
            const score = itemScore(record.score);
            const max = collectiveScoreNumber(record.maxScore);
            const keyAnswer = answerText(record.correctAnswer);
            const response = answerText(record.studentAnswer);
            if (!items.has(key)) items.set(key, {studentRecord:null, maximums:new Set(), answers:new Map(), scores:[], definition});
            const item = items.get(key);
            if (max > 0) item.maximums.add(max);
            if (keyAnswer) item.answers.set(answerKey(keyAnswer), keyAnswer);
            if (score != null) item.scores.push({score,max});
            if (peer === student) item.studentRecord = {score,max,keyAnswer,response,recorded:record.answerColumnPresent === true,sharedScore:record.sharedScore};
        }
    }

    return [...items.entries()].flatMap(([key, item]) => {
        const {studentRecord: own, definition, maximums, answers} = item;
        if (!item.scores.length && !answers.size && !answerText(definition?.correctAnswer) && !own?.response && !own?.recorded) return [];
        const defaultMax = collectiveScoreNumber(definition?.maxScore);
        const commonMax = maximums.size === 1 ? maximums.values().next().value : defaultMax > 0 && !maximums.size ? defaultMax : null;
        const max = own?.max > 0 ? own.max : commonMax;
        const valid = (score, limit) => score != null && limit > 0 && score >= 0 && score <= limit;
        let totalScore = 0, totalMax = 0, count = 0;
        for (const entry of item.scores) {
            const limit = entry.max > 0 ? entry.max : commonMax;
            if (!valid(entry.score, limit)) continue;
            totalScore += entry.score;
            totalMax += limit;
            count++;
        }
        const columnSuffix = /_c(?:ol)?(\d+)$/i.exec(key);
        const name = definition?.name || (columnSuffix ? key.slice(0, columnSuffix.index) : key);
        return [{
            name: name + (columnSuffix ? '（列 ' + (Number(columnSuffix[1])+1) + '）' : '') + (own?.sharedScore ? '（合并计分）' : ''),
            score: own?.score ?? null,
            max,
            rate: valid(own?.score, max) ? own.score / max : null,
            cohortRate: count ? totalScore / totalMax : null,
            count,
            response: own?.response || (own?.recorded ? '空白' : ''),
            correct: own?.keyAnswer || answerText(definition?.correctAnswer) || (answers.size === 1 ? answers.values().next().value : ''),
            conflictingAnswers: answers.size > 1
        }];
    });
}

const percentage = value => Number((value * 100).toFixed(1)) + '%';
function rateCell(value, count) {
    if (value == null) return '—';
    return '<div class="personal-item-rate"><span>'+percentage(value)+(count ? ' <small>· '+count+'人</small>' : '')+'</span>'+
        '<span aria-hidden="true" class="personal-item-meter"><i style="width:'+percentage(value)+'"></i></span></div>';
}

function comparison(row) {
    if (row.rate == null || row.cohortRate == null) return '—';
    const gap = Number(((row.rate - row.cohortRate) * 100).toFixed(1));
    const style = gap > 0 ? 'personal-item-ahead' : gap < 0 ? 'sr-warn' : '';
    return '<span class="sr-pill '+style+'">'+(gap > 0 ? '+' : '')+gap+' 个百分点</span>';
}

function showDialog(student, subjects, preferredSubject, students, headers) {
    const dialog = $('personalItemDialog');
    const choices = $('personalItemSubjects');
    const content = $('personalItemContent');
    const name = student.name || getStudentDisplayName(student);
    const identity = [name,student.class].filter(Boolean).join(' · ');
    const exam = DataPool.getCurrentBatch()?.label || $('newBatchName')?.value.trim() || '当前考试';
    const dialogTitle = $('personalItemTitle');
    dialogTitle.textContent = identity;
    const fullMarks = expandSubjectFullMarks(getSubjectFullMarksFromInputs(), students);
    $('personalItemExam').textContent = exam+' · 本次考试小题对比';
    choices.replaceChildren();
    content.replaceChildren();
    const select = subject => {
        const rawScore = student.subjects?.[subject]?.score;
        const score = hasMeaningfulValue(rawScore) ? collectiveScoreNumber(rawScore) : null;
        const max = Object.hasOwn(fullMarks, subject) ? fullMarks[subject] : null;
        const subjectScore = subject+' '+(score ?? '—')+' / '+(max ?? '—');
        dialogTitle.textContent = identity+' · '+subjectScore;
        for (const button of choices.children) button.setAttribute('aria-pressed',String(button.textContent === subject));
        const items = collectSubjectItems(student, students, headers, subject);
        const section = document.createElement('section');
        section.dataset.reportListImage = 'personal-items';
        section.dataset.reportImageCaption = [name,student.class,exam,subjectScore].filter(Boolean).join(' · ');
        const title = escapeHtml(subject)+'小题得分对比';
        section.innerHTML = renderReportListImageHeading(title,{heading:'h3'})+
            '<div class="scroll-container"><table class="sr-table"><thead><tr><th scope="col">题号 / 模块</th><th scope="col">得分 / 满分</th><th scope="col">学生作答</th><th scope="col">正确答案</th><th scope="col">个人得分率</th><th scope="col">全体得分率</th><th scope="col">与全体差值</th></tr></thead><tbody>'+
            items.map(row=>{
                const chosenKey = answerKey(row.response);
                const correctKey = answerKey(row.correct);
                const correctIsChoice = /^[A-H]{1,8}$/.test(correctKey);
                const wrongChoice = correctIsChoice && /^[A-H]{1,8}$/.test(chosenKey) && chosenKey !== correctKey;
                const answer = escapeHtml(row.response || '—');
                const response = wrongChoice ? '<span class="personal-item-wrong-option" aria-label="错选 '+answer+'">'+answer+'</span>' : answer;
                const correct = row.correct
                    ? (correctIsChoice ? '<span class="collective-correct-option">'+escapeHtml(row.correct)+'</span>' : escapeHtml(row.correct))
                    : row.conflictingAnswers ? '记录不一致' : '—';
                return '<tr><td>'+escapeHtml(row.name)+'</td><td>'+(row.score ?? '—')+' / '+(row.max ?? '—')+
                    '</td><td>'+response+'</td><td>'+correct+'</td><td>'+rateCell(row.rate)+
                    '</td><td>'+rateCell(row.cohortRate,row.count)+'</td><td>'+comparison(row)+'</td></tr>';
            }).join('')+'</tbody></table></div>'+
            '<p class="sr-note-box">全体范围为本次考试全部已导入学生。每题用有效记录的总得分除以总满分，人数随题显示。「—」表示缺少可用数据。</p>';
        content.replaceChildren(section);
    };
    for (const subject of subjects) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = subject;
        button.setAttribute('aria-pressed','false');
        button.addEventListener('click',()=>select(subject));
        choices.append(button);
    }
    if (subjects.includes(preferredSubject)) select(preferredSubject);
    else if (subjects.length === 1) select(subjects[0]);
    else content.textContent = '请选择要查看的科目。';
    dialog.showModal();
    (choices.querySelector('[aria-pressed="true"]') || choices.firstElementChild)?.focus();
}

function forRanking(students, headers) {
    const indices = new Map(students.map((student,index) => [student,index]));
    const subjectsByStudent = new Map();
    function available(student) {
        if (!subjectsByStudent.has(student)) {
            subjectsByStudent.set(student, Object.entries(student.subjects || {}).filter(([name,subject]) => {
                const definitions = headers.find(header => header.name === name)?.subScoreQuestionMap;
                return Object.entries(subject.subScores || {}).some(([key,raw]) => {
                    const item = itemRecord(raw);
                    if (!isDetailItem(key, item, definitions?.[key])) return false;
                    const score = itemScore(item.score);
                    return score != null && score >= 0;
                });
            }
            ).map(([subject])=>subject));
        }
        return subjectsByStudent.get(student);
    }
    return {
        cell(student, subject, contents) {
            if (!available(student).length) return contents;
            const label = escapeHtml([student.name || getStudentDisplayName(student),student.class].filter(Boolean).join(' '));
            return '<button type="button" class="personal-item-trigger" data-item-student="'+indices.get(student)+
                '" data-item-subject="'+escapeHtml(subject)+'" title="查看小题得分对比" aria-label="查看 '+label+' 的小题得分对比">'+contents+'</button>';
        },
        open(event) {
            const button = event.target?.closest?.('button[data-item-student]');
            if (!button || students !== combinedStudentData) return;
            const student = students[Number(button.dataset.itemStudent)];
            if (student && available(student).length) showDialog(student,available(student),button.dataset.itemSubject,students,headers);
        }
    };
}

root.PersonalItemDetail = {forRanking};
})(window);
