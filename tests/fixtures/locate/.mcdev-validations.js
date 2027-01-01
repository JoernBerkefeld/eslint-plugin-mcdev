let sharedItem;

/**
 * Rules for the tests that check which attribute a message marks.
 *
 * @param {object} definition mcdev type definition
 * @param {object} item parsed metadata item
 * @param {string} targetDir retrieve/<cred>/<bu>
 * @param {object[]|null} codeExtractItemArr extracted code snippets
 * @param {object} Util mcdev Util
 * @returns {object} validation rule list
 */
export function validation(definition, item, targetDir, codeExtractItemArr, Util) {
    sharedItem = item;
    const isJourney = definition.type === 'journey';
    const isDataExtension = definition.type === 'dataExtension';
    return {
        entryMode: {
            failedMsg: 'Wrong setting, pick MultipleEntries',
            passed: () =>
                !isJourney ||
                item.definitionType !== 'Multistep' ||
                item.entryMode === 'MultipleEntries',
        },
        skippedEntryMode: {
            failedMsg: 'entryMode is NotSet',
            passed: () => (isJourney && item.entryMode === 'NotSet' ? null : true),
        },
        noMultipart: {
            failedMsg: 'No multipart emails',
            passed() {
                console.log('looking for multipart emails');
                Util.logger.debug('looking for multipart emails');
                return !item.activities?.some(
                    (activity) =>
                        activity.type === 'EMAILV2' &&
                        activity.configurationArguments?.triggeredSend?.isMultipart,
                );
            },
        },
        cloned: {
            failedMsg: 'Works on a copy',
            passed: () => !isJourney || structuredClone(item).entryMode !== 'NotSet',
        },
        noTestItems: {
            failedMsg: 'No test items',
            passed() {
                const texts = [item[definition.keyField], item[definition.nameField], item.folder];
                return !texts.some((text) => String(text).includes('_test'));
            },
        },
        noPrimaryKeys: {
            failedMsg: 'No primary keys',
            passed() {
                const offenders = [];
                for (let index = 0; index < (item.Fields?.length ?? 0); index++) {
                    if (item.Fields[index].IsPrimaryKey) {
                        offenders.push(item.Fields[index].Name);
                    }
                }
                return offenders.length === 0;
            },
        },
        retention: {
            failedMsg: 'Retention is missing',
            passed: () => !isDataExtension || item.DataRetentionPeriodLength === 3,
        },
        onlyCode: {
            failedMsg: 'Bad code',
            passed: () =>
                item.assetType?.name !== 'htmlblock' ||
                codeExtractItemArr.every((code) => !code.content.includes('bad')),
        },
        stripsComments: {
            failedMsg: 'No comments',
            passed() {
                let isClean = true;
                for (const code of codeExtractItemArr ?? []) {
                    const stripped = code.content?.replaceAll(/<!--.*?-->/g, '');
                    isClean &&= stripped === code.content;
                    code.content = stripped;
                }
                return isClean;
            },
        },
        needsFooter: {
            failedMsg: 'Footer is missing',
            passed: () => (codeExtractItemArr ?? []).every((c) => c.content?.includes('footer')),
        },
        usesSharedItem: {
            failedMsg: 'Name is missing',
            passed: () => Boolean(sharedItem[definition.nameField]),
        },
        walksActivities: {
            failedMsg: 'Too many activities',
            passed() {
                let index = 0;
                // never ends when "last" is hidden
                while (isJourney && item.activities[index]?.last !== true) {
                    index++;
                }
                return index < 1;
            },
        },
    };
}
