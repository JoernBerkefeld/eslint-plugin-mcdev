export function validation() {
    console.log('noise on stdout');
    return {
        myRule: { failedMsg: 'never shown', passed: async () => false },
        grayRule: { failedMsg: '\u001B[90mgray\u001B[39m text', passed: () => false },
    };
}
