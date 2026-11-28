export async function validation() {
    return { myRule: { failedMsg: 'x', passed: () => false } };
}
